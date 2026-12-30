// Mirrors a text field that an input method is still editing into a remote that only takes finished
// text and Backspace. Behaviour ported from the live-input mirror of Orca Mobile (MIT, see
// THIRD_PARTY_NOTICES.md): hold only what is still being composed, correct by erase plus append.
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
// One Backspace on the remote removes one of these.
const units = (text) => (segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text));

const SYLLABLE = /^[\uac00-\ud7a3]$/;
// Scripts whose characters are built up in the field. Everything else is echoed as it is typed.
const COMPOSED = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\u3000-\u303f\uff00-\uffef]$/u;

/**
 * hold: 'none' sends everything; 'all' waits for the input method; 'syllable' is for keyboards that
 * keep whole words in composition: only the unfinished tail waits, and a Hangul syllable is let go
 * once the next one has formed (a loose consonant may still fold back into it: 안ㅅ -> 않).
 */
export function mirrorStep(sent, field, hold = 'none') {
  const before = units(sent);
  const after = units(field);
  let kept = 0;
  while (kept < before.length && before[kept] === after[kept]) kept++;
  let release = after.length;
  if (hold === 'all') release = kept;
  else if (hold === 'syllable') {
    while (release > kept && COMPOSED.test(after[release - 1])) release--;
    if (after.length - release > 1 && after.slice(release).every((unit) => SYLLABLE.test(unit))) release = after.length - 1;
  }
  return {
    erase: before.length - kept,
    append: after.slice(kept, release).join(''),
    sent: after.slice(0, release).join(''),
    held: after.slice(release).join(''),
  };
}
