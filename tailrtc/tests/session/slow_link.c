/* A first picture over a slow link with a short queue, as on a relayed mobile connection.
 * The peer behaves like Chromium: it reports arrivals, asks again for missing packets and asks for
 * a new key frame when no part of one arrives any more. */
#include "session/support.h"

enum { ONE_WAY_MS = 100, KEY_BYTES = 130000, NET = 4096 };

typedef struct {
    uint64_t at_ms;
    int len;
    uint8_t data[1500];
} link_pkt_t;

typedef struct {
    link_pkt_t pkt[NET];
    unsigned head, tail;
} link_t;

static link_t down, up;

static void link_push(link_t *l, const uint8_t *data, int len, uint64_t at_ms)
{
    CHECK(l->tail - l->head < NET && len > 0 && len <= (int)sizeof(l->pkt[0].data));
    link_pkt_t *p = &l->pkt[l->tail++ % NET];
    p->at_ms = at_ms;
    p->len = len;
    memcpy(p->data, data, (size_t)len);
}

static void send_feedback(tailrtc_srtp_t *srtp, uint8_t *buf, int len, uint64_t now)
{
    buf[2] = 0;
    buf[3] = (uint8_t)(len / 4 - 1);
    CHECK(tailrtc_srtp_protect_rtcp(srtp, buf, &len, 1500) == 0);
    link_push(&up, buf, len, now + ONE_WAY_MS);
}

/* lose_percent: also lose that share of all packets. limit_ms: the picture must be there by then, unless nothing is
 * lost: then the link only may not hold back what follows, or the viewer takes the connection for dead.
 * busy_ms: what an earlier connection left in the queue. A fast link starts out taken for a slow one.
 * min_bps: go on to limit_ms with a moving picture, of which so much must arrive in the second half. */
static void run_link(uint32_t link_bps, unsigned queue_pkts, unsigned lose_percent, unsigned limit_ms, unsigned busy_ms,
                     int fast, unsigned min_bps)
{
    memset(&down, 0, sizeof(down));
    memset(&up, 0, sizeof(up));
    session_cb_state_t cb_state;
    memset(&cb_state, 0, sizeof(cb_state));
    tailrtc_config_t cfg = {0};
    cfg.user_data = &cb_state;
    cfg.on_connected = on_connected_cb;
    cfg.on_request_keyframe = on_keyframe_cb;
    cfg.max_bitrate_bps = 20000000u;
    cfg.mtu = 1200u;
    tailrtc_t *rtc = tailrtc_create(&cfg);
    CHECK(rtc != NULL);

    uint16_t peer_port = 0;
    tailrtc_sock_t peer_sock = make_loopback_udp_sock(&peer_port);
    tailrtc_dtls_t *peer_dtls = tailrtc_dtls_create();
    CHECK(peer_dtls != NULL);
    char offer[2048], answer[4096];
    snprintf(offer, sizeof(offer),
             "v=0\r\no=- 7001 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\n"
             "m=video 9 UDP/TLS/RTP/SAVPF 104 105\r\nc=IN IP4 127.0.0.1\r\n"
             "a=candidate:1 1 udp 2122260223 127.0.0.1 %u typ host generation 0\r\n"
             "a=ice-ufrag:slowufrg\r\na=ice-pwd:slowpassword123456789012\r\n"
             "a=fingerprint:sha-256 %s\r\na=setup:active\r\na=mid:0\r\n"
             "a=extmap:5 http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01\r\n"
             "a=recvonly\r\na=rtcp-mux\r\na=rtpmap:104 H264/90000\r\n"
             "a=rtcp-fb:104 transport-cc\r\na=rtcp-fb:104 nack\r\na=rtcp-fb:104 nack pli\r\n"
             "a=fmtp:104 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640032\r\n"
             "a=rtpmap:105 rtx/90000\r\na=fmtp:105 apt=104\r\n",
             (unsigned)peer_port, tailrtc_dtls_fingerprint(peer_dtls));
    const char *host_ips[] = {"127.0.0.1"};
    CHECK(tailrtc_handle_offer(rtc, offer, host_ips, 1, answer, sizeof(answer)) == 0);
    char ufrag[64], pwd[128], fp[128];
    CHECK(parse_answer_field(answer, "a=ice-ufrag:", ufrag, sizeof(ufrag)) == 0);
    CHECK(parse_answer_field(answer, "a=ice-pwd:", pwd, sizeof(pwd)) == 0);
    CHECK(parse_answer_field(answer, "a=fingerprint:sha-256 ", fp, sizeof(fp)) == 0);
    uint32_t ssrc = parse_answer_ssrc(answer);

    peer_udp_ctx_t pctx;
    tailrtc_srtp_keys_t keys;
    const uint8_t tx_id[12] = {7, 4, 3, 2, 1, 0, 9, 8, 7, 6, 5, 4};
    establish_peer_ice_dtls(rtc, &cb_state, peer_dtls, &pctx, peer_sock, tailrtc_local_port(rtc),
                            ufrag, pwd, fp, "slowufrg", 0x5566778899AABBDDULL, tx_id, &keys);
    tailrtc_srtp_t *srtp = tailrtc_srtp_create(&keys);
    CHECK(srtp != NULL);
    /* The handshake ran without the delay of the link. Over a real one the first frame leaves before a
     * round trip was measured. */
    tailrtc_bwe_init(&rtc->bwe, 300000u, 20000000u);
    rtc->bwe.min_rtt_ms = rtc->io_rtt_ms = rtc->rtt_ms = 0.0;
    if (fast) rtc->slow_bps = rtc->slow_carried_bps = 100000.0;

    static uint8_t key[KEY_BYTES], delta[4000];
    static uint8_t got[65536], tries[65536];
    static uint64_t asked_ms[65536], twcc_at[65536];
    memset(got, 0, sizeof(got));
    memset(tries, 0, sizeof(tries));
    memset(asked_ms, 0, sizeof(asked_ms));
    memset(twcc_at, 0, sizeof(twcc_at));
    memset(key, 0xAB, sizeof(key));
    memset(delta, 0xCD, sizeof(delta));
    size_t delta_len = min_bps ? sizeof(delta) : 300u;
    tailrtc_wr_be32(key, sizeof(key) - 4u);
    key[4] = 0x65;
    tailrtc_wr_be32(delta, (uint32_t)delta_len - 4u);
    delta[4] = 0x41;
    uint8_t sps[8] = {0x67, 0x64, 0x00, 0x32, 0xAC, 0xD9, 0x40, 0x50}, pps[4] = {0x68, 0xEB, 0xEC, 0xB2};
    tailrtc_video_frame_t frame = {0};
    frame.codec = TAILRTC_CODEC_H264;
    frame.is_avcc = 1;
    frame.sps = sps, frame.sps_len = sizeof(sps);
    frame.pps = pps, frame.pps_len = sizeof(pps);

    struct { uint16_t first; int count; uint32_t ts; } keyframe[256];
    int keyframes = 0, requests = -1, lost = 0, delivered = 0, complete = 0;
    unsigned share = 0, late_bytes = 0;
    int has_seq = 0, has_twcc = 0;
    uint16_t next_seq = 0, first_seq = 0, twcc_base = 0, twcc_next = 0;
    uint8_t fb_count = 0;
    uint64_t start = tailrtc_now_ms(), now = start, link_free = (start + busy_ms) * 1000u, picture_ms = 0, longest_wait = 0;
    uint64_t next_delta = start, next_fb = start, key_part_ms = start, pli_ms = start;

    while ((!complete || min_bps || (fast && rtc->slow_bps > 0.0)) && (now = tailrtc_now_ms()) < start + limit_ms) {
        /* The host: a new key frame for every request, small changes in between */
        int wanted = atomic_load(&cb_state.keyframe_req_count);
        rtc->last_consent_ms = now; /* the link carries no ICE */
        frame.rtp_timestamp_90khz = (uint32_t)(now * 90u);
        if (wanted != requests && keyframes < 256) {
            requests = wanted;
            frame.data = key, frame.len = sizeof(key), frame.is_keyframe = 1;
            keyframe[keyframes].first = rtc->rtp_sender.seq;
            keyframe[keyframes].ts = frame.rtp_timestamp_90khz;
            keyframe[keyframes].count = tailrtc_send_video_frame_ex(rtc, &frame);
            if (keyframe[keyframes].count > 0) keyframes++;
            next_delta = now + 33u;
        } else if (now >= next_delta) {
            frame.data = delta, frame.len = delta_len, frame.is_keyframe = 0;
            tailrtc_send_video_frame_ex(rtc, &frame);
            next_delta = now + 33u;
        }

        /* Into the link; what finds its queue full is lost */
        uint8_t rx[2048];
        ssize_t n = 0;
        if (test_poll_read(peer_sock, 1))
            while ((n = tailrtc_recvfrom(peer_sock, rx, sizeof(rx), 0, NULL, NULL)) > 0) {
                if (tailrtc_demux_packet(rx, (size_t)n) != TAILRTC_PKT_RTP) continue;
                unsigned waiting = 0;
                for (unsigned i = down.head; i != down.tail; i++) waiting += down.pkt[i % NET].at_ms > now + ONE_WAY_MS;
                if (waiting >= queue_pkts || (share += lose_percent) % 100u < lose_percent) { lost++; continue; }
                if (link_free < now * 1000u) link_free = now * 1000u;
                link_free += (uint64_t)n * 8000000u / link_bps;
                if (link_free / 1000u - now > longest_wait) longest_wait = link_free / 1000u - now;
                link_push(&down, rx, (int)n, link_free / 1000u + ONE_WAY_MS);
            }
        for (; up.head != up.tail && up.pkt[up.head % NET].at_ms <= now; up.head++) {
            link_pkt_t *p = &up.pkt[up.head % NET];
            tailrtc_sendto(peer_sock, p->data, (size_t)p->len, 0, (const struct sockaddr *)&pctx.server_addr,
                           sizeof(pctx.server_addr));
        }

        /* The viewer */
        for (; down.head != down.tail && down.pkt[down.head % NET].at_ms <= now; down.head++) {
            link_pkt_t *p = &down.pkt[down.head % NET];
            int len = p->len;
            CHECK(tailrtc_srtp_unprotect_rtp(srtp, p->data, &len) == 0);
            delivered++;
            if (now >= start + limit_ms / 2u) late_bytes += (unsigned)p->len;
            int ext_len = tailrtc_rd_be16(p->data + 14) * 4, twcc = -1;
            for (int i = 16; i < 16 + ext_len;) {
                if (p->data[i] == 0) { i++; continue; }
                if (p->data[i] >> 4 == 5) twcc = tailrtc_rd_be16(p->data + i + 1);
                i += 2 + (p->data[i] & 15);
            }
            CHECK(twcc >= 0);
            if (!has_twcc) twcc_base = twcc_next = (uint16_t)twcc, has_twcc = 1;
            twcc_at[twcc] = now;
            if ((int16_t)(twcc - twcc_next) >= 0) twcc_next = (uint16_t)(twcc + 1);
            uint16_t seq = (p->data[1] & 127u) == 105u ? tailrtc_rd_be16(p->data + 16 + ext_len) : tailrtc_rd_be16(p->data + 2);
            if (!has_seq) first_seq = next_seq = seq, has_seq = 1;
            got[seq] = 1;
            if ((int16_t)(seq - next_seq) >= 0) next_seq = (uint16_t)(seq + 1);
            for (int k = 0; k < keyframes; k++) {
                if (keyframe[k].ts != tailrtc_rd_be32(p->data + 4)) continue;
                key_part_ms = now;
                int have = 0;
                for (int i = 0; i < keyframe[k].count; i++) have += got[(uint16_t)(keyframe[k].first + i)];
                if (!complete && have == keyframe[k].count) complete = 1, picture_ms = now;
            }
        }
        int want_key = !complete && now - key_part_ms >= 200u;
        if (now >= next_fb) {
            next_fb = now + 100u;
            if (twcc_base != twcc_next) { /* two-bit symbols: 2 = arrived, 16-bit delta of 250 us */
                uint8_t fb[1500] = {0x8F, 205};
                unsigned count = (uint16_t)(twcc_next - twcc_base);
                if (count > 400u) count = 400u;
                uint64_t ref = 0;
                for (unsigned i = 0; i < count && !ref; i++) ref = twcc_at[(uint16_t)(twcc_base + i)];
                ref /= 64u;
                tailrtc_wr_be32(fb + 8, ssrc);
                fb[12] = (uint8_t)(twcc_base >> 8), fb[13] = (uint8_t)twcc_base;
                fb[14] = (uint8_t)(count >> 8), fb[15] = (uint8_t)count;
                fb[16] = (uint8_t)(ref >> 16), fb[17] = (uint8_t)(ref >> 8), fb[18] = (uint8_t)ref, fb[19] = fb_count++;
                int pos = 20;
                for (unsigned i = 0; i < count; i += 7u, pos += 2) {
                    uint16_t chunk = 0xC000u;
                    for (unsigned j = 0; j < 7u && i + j < count; j++)
                        if (twcc_at[(uint16_t)(twcc_base + i + j)]) chunk |= (uint16_t)(2u << (12u - 2u * j));
                    fb[pos] = (uint8_t)(chunk >> 8), fb[pos + 1] = (uint8_t)chunk;
                }
                uint64_t last = ref * 64u;
                for (unsigned i = 0; i < count; i++) {
                    uint64_t at = twcc_at[(uint16_t)(twcc_base + i)];
                    if (!at) continue;
                    int16_t d = (int16_t)(((int64_t)at - (int64_t)last) * 4);
                    fb[pos++] = (uint8_t)((uint16_t)d >> 8), fb[pos++] = (uint8_t)d;
                    last = at;
                }
                while (pos & 3) fb[pos++] = 0;
                twcc_base = (uint16_t)(twcc_base + count);
                send_feedback(srtp, fb, pos, now);
            }
            uint8_t nack[1500] = {0x81, 205};
            int pos = 12;
            tailrtc_wr_be32(nack + 8, ssrc);
            for (uint16_t s = first_seq; has_seq && s != next_seq && pos < 1000; s++) {
                if (got[s] || (tries[s] && now - asked_ms[s] < 2u * ONE_WAY_MS + 50u)) continue;
                if (tries[s] >= 10) { want_key |= tries[s] == 10; tries[s] = 11; continue; }
                tries[s]++;
                asked_ms[s] = now;
                nack[pos] = (uint8_t)(s >> 8), nack[pos + 1] = (uint8_t)s;
                pos += 4;
            }
            if (pos > 12) send_feedback(srtp, nack, pos, now);
        }
        if (want_key && now - pli_ms >= 200u) {
            uint8_t pli[1500] = {0x81, 206};
            tailrtc_wr_be32(pli + 8, ssrc);
            pli_ms = now;
            send_feedback(srtp, pli, 12, now);
        }
    }
    printf("%u kbit/s: first picture %s after %d ms; %d key frames sent, %d packets delivered, %d lost, %d ms in the queue, %u kbit/s in the end\n",
           link_bps / 1000u, complete ? "whole" : "NOT whole", (int)((complete ? picture_ms : now) - start), keyframes, delivered, lost, (int)longest_wait,
           late_bytes / (limit_ms / 2u) * 8u);
    CHECK(longest_wait < 15000u && (complete || !lost) && (!fast || rtc->slow_bps <= 0.0) &&
          late_bytes / (limit_ms / 2u) * 8000u >= min_bps);

    tailrtc_destroy(rtc);
    tailrtc_srtp_destroy(srtp);
    tailrtc_dtls_destroy(peer_dtls);
    tailrtc_sock_close(peer_sock);
}

void run_slow_link_first_picture_scenario(void)
{
    run_link(300000u, 60u, 0, 15000u, 0, 0, 0);
    run_link(60000u, 1000u, 0, 7000u, 5000u, 0, 0);
    run_link(20000000u, 60u, 10, 25000u, 0, 1, 0);
    run_link(20000000u, 60u, 33, 25000u, 0, 1, 0);
    /* Both lose half of what is sent at first: one has hardly a queue, the other a poor radio signal */
    run_link(400000u, 3u, 0, 30000u, 0, 0, 0);
    run_link(20000000u, 400u, 40, 20000u, 0, 1, 400000u);
}
