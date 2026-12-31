// A slow road between the two WebRTC peers. Chrome's own network throttling leaves WebRTC alone,
// so their packets go through here.
import dgram from 'node:dgram';

/** Passes packets to the peer at ip:port. `link` {delay ms, kbps, down} may change at any time. */
export async function startLink(link, ip, port) {
  const sockets = await Promise.all([0, 1].map(() => new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    socket.on('error', () => {});
    // This machine only: a firewall asks its owner about anything that listens further out.
    socket.bind(0, '127.0.0.1', () => resolve(socket));
  })));
  const [toViewer, toHost] = sockets;
  let viewer;
  const lane = (send) => {
    const waiting = [];
    let busy = false;
    const next = () => {
      const packet = waiting.shift();
      busy = Boolean(packet);
      if (!busy) return;
      setTimeout(send, link.delay || 0, packet);
      setTimeout(next, link.kbps ? (packet.length * 8) / link.kbps : 0);
    };
    return (packet) => {
      if (link.down) return;
      // As a fair router does: what keeps a connection alive does not wait behind a picture.
      // Media starts with a byte of 128 to 191 (RFC 7983); the rest is the handshake and the data channels.
      if (packet.length < 300 || packet[0] < 128) return void setTimeout(send, link.delay || 0, packet);
      waiting.push(packet);
      if (!busy) next();
    };
  };
  const up = lane((packet) => toHost.send(packet, port, ip));
  const down = lane((packet) => viewer && toViewer.send(packet, viewer.port, viewer.address));
  toViewer.on('message', (packet, from) => { viewer = from; up(packet); });
  toHost.on('message', down);
  for (const socket of sockets) socket.unref();
  return toViewer.address().port;
}
