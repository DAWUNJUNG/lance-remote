#!/usr/bin/env node
// Stands in for the native key helper: the test plays the keyboard over a local socket.
import { connect } from 'node:net';
const s = connect(process.env.FAKE_KEYBOARD);
process.stdin.pipe(s);
s.pipe(process.stdout);
s.on('error', () => process.exit(0));
