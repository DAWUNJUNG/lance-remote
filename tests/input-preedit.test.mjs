import assert from 'node:assert/strict';
import test from 'node:test';
import { mirrorStep } from '../web/input-preedit.js';

/** Feeds successive field contents and keeps what a remote editor would show. */
function type(fields, hold = 'syllable') {
  let sent = '';
  let remote = '';
  const log = [];
  for (const field of fields) {
    const [text, mode] = Array.isArray(field) ? field : [field, hold];
    const step = mirrorStep(sent, text, mode);
    remote = [...remote].slice(0, [...remote].length - step.erase).join('') + step.append;
    sent = step.sent;
    assert.equal(remote, sent);
    assert.equal(sent + step.held, text);
    log.push(`${'<'.repeat(step.erase)}${step.append}|${step.held}`);
  }
  return { log, remote };
}

test('Hangul: only the syllable in progress waits, and each is let go as the next forms', () => {
  assert.deepEqual(type(['ㅎ', '하', '한', '한ㄱ', '한그', '한글', '한글ㅇ', '한글이']).log,
    ['|ㅎ', '|하', '|한', '|한ㄱ', '한|그', '|글', '|글ㅇ', '글|이']);
});

test('Hangul: a final consonant moving to the next syllable never reaches the remote wrong', () => {
  assert.deepEqual(type(['ㄱ', '가', '각', '가가']).log, ['|ㄱ', '|가', '|각', '가|가']);
  assert.deepEqual(type(['안', '안ㅅ', '않', '안히']).log, ['|안', '|안ㅅ', '|않', '안|히']);
});

test('the end of the composition sends what is left, once', () => {
  const { log, remote } = type(['안', '안녀', '안녕', ['안녕', 'none'], ['안녕', 'none'], ['안녕 ', 'none']]);
  assert.deepEqual(log, ['|안', '안|녀', '|녕', '녕|', '|', ' |']);
  assert.equal(remote, '안녕 ');
});

test('Backspace takes the syllable apart in the field first, then on the remote', () => {
  assert.deepEqual(type(['가', '가나', '가ㄴ', '가', '']).log, ['|가', '가|나', '|ㄴ', '|', '<|']);
});

test('a keyboard that composes Latin words echoes every letter and corrects a replaced word', () => {
  assert.deepEqual(type(['t', 'te', 'teh', ['the ', 'none']]).log, ['t|', 'e|', 'h|', '<<he |']);
  assert.deepEqual(type(['hoa', 'hoà']).log, ['hoa|', '<à|']);
});

test('Japanese and Chinese wait as long as they are composed', () => {
  assert.deepEqual(type(['k', 'か', 'かん', ['漢', 'none']]).log, ['k|', '<|か', '|かん', '漢|']);
  assert.deepEqual(type(['ni', 'nihao', ['你好', 'none']], 'all').log, ['|ni', '|nihao', '你好|']);
});

test('a keyboard without composition is corrected in place', () => {
  assert.deepEqual(type(['ㅎ', '하', '한'], 'none').log, ['ㅎ|', '<하|', '<한|']);
});

test('what one Backspace removes counts as one', () => {
  assert.equal(mirrorStep('a👨‍👩‍👧', 'a', 'none').erase, 1);
  assert.equal(mirrorStep('ok👍', 'ok👍🏽', 'none').erase, 1);
});
