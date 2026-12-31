// Signs again with our own certificate (macos/import-signing-certificate.sh sets SIGN_IDENTITY), before the
// disk image is made. electron-builder itself takes only certificates that this Mac trusts.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export default function sign({ electronPlatformName, appOutDir, packager }) {
  const identity = process.env.SIGN_IDENTITY;
  if (electronPlatformName !== 'darwin' || !identity || identity === '-') return;
  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
  // --deep leaves out programs among the resources.
  const entitlements = path.join(import.meta.dirname, 'entitlements.mac.plist');
  for (const args of [[path.join(app, 'Contents/Resources/native/keyhelper')], ['--deep', '--entitlements', entitlements, app]]) {
    execFileSync('codesign', ['--force', '--timestamp=none', '--options', 'runtime', '--sign', identity, ...args], { stdio: 'inherit' });
  }
}
