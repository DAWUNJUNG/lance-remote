import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';

/** Owns the key helper process. Emits 'key' {down, code, capsLock}, 'held' code,
 *  'escape', 'lost', 'trusted'. */
export class Capture extends EventEmitter {
  trusted = false;
  refused = false; // the system does not allow it; without a helper nobody knows
  armed = false;
  #child = null;
  #ends = [];
  #times = 0; // how often it was armed: a 'lost' from before the last time is old news
  #file;

  constructor(file) {
    super();
    this.#file = file;
    this.#start();
  }

  #start() {
    let child;
    try {
      child = spawn(this.#file, [String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch { return; }
    this.#child = child;
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (line) => this.#line(line.trim()));
    child.on('error', () => {});
    child.on('exit', () => {
      if (this.#child !== child) return;
      this.#child = null;
      this.#set(false, false);
      this.#lost();
      this.#ends = [...this.#ends.filter((at) => Date.now() - at < 60000), Date.now()];
      setTimeout(() => this.#start(), this.#ends.length > 3 ? 60000 : 1000).unref();
    });
  }

  #set(trusted, refused) {
    if (this.trusted === trusted && this.refused === refused) return;
    Object.assign(this, { trusted, refused });
    this.emit('trusted', trusted);
  }

  #lost(why = 'lost') {
    if (!this.armed) return;
    this.armed = false;
    this.emit(why);
  }

  #line(line) {
    const key = /^k ([du]) (\w{1,24}) ([01])$/.exec(line);
    if (key) {
      // Lines already on their way when we let go are not for the remote computer any more.
      if (this.armed) this.emit('key', { down: key[1] === 'd', code: key[2], capsLock: key[3] === '1' });
    } else if (line === 'trusted 1' || line === 'trusted 0') this.#set(line.endsWith('1'), line.endsWith('0'));
    else if (/^h \w{1,24}$/.test(line)) this.armed && this.emit('held', line.slice(2));
    else if (line === `lost ${this.#times}`) this.#lost();
    else if (line === 'escape') {
      this.#say('disarm'); // it may have been armed again after it said so
      this.#lost(line);
    }
  }

  #say(cmd) { this.#child?.stdin.write(cmd + '\n'); }

  arm(on) {
    on &&= this.trusted;
    if (on === this.armed) return;
    this.armed = on;
    this.#say(on ? `arm ${++this.#times}` : 'disarm');
  }

  askPermission() { this.#say('prompt'); }

  stop() {
    const child = this.#child;
    this.#child = null;
    this.armed = false;
    child?.kill();
  }
}
