"""Real macOS package round trips using the Release app."""

import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / 'macos/.build/Lance Version.app'


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True)


def digest(path):
    return hashlib.sha256(path.read_bytes()).digest()


def app_files(app):
    return {str(p.relative_to(app)): (p.readlink() if p.is_symlink() else digest(p))
            for p in app.rglob('*') if p.is_file() or p.is_symlink()}


@unittest.skipUnless(sys.platform == 'darwin' and APP.exists(), 'Requires a macOS Release app')
class PackageCompressionTest(unittest.TestCase):
    def test_dmg_holds_the_signed_app(self):
        images = list((ROOT / 'macos/dist').glob('*.dmg'))
        self.assertTrue(images, 'release.sh made no image')
        for image in images:
            run('hdiutil', 'verify', str(image))
            with tempfile.TemporaryDirectory(prefix='lance-version-package-test-') as mount:
                run('hdiutil', 'attach', '-readonly', '-nobrowse', '-mountpoint', mount, str(image))
                try:
                    self.assertEqual(app_files(APP), app_files(Path(mount) / APP.name))
                    self.assertEqual((Path(mount) / 'Applications').readlink(), Path('/Applications'))
                    run('codesign', '--verify', '--deep', '--strict', str(Path(mount) / APP.name))
                finally:
                    run('hdiutil', 'detach', mount)

    def test_zip_ditto_and_tar_round_trip(self):
        with tempfile.TemporaryDirectory(prefix='tailremote-package-test-') as directory:
            temporary = Path(directory)
            archive = temporary / 'app.zip'
            run('ditto', '-c', '-k', '--norsrc', '--noextattr', '--keepParent', str(APP), str(archive))
            run(sys.executable, str(ROOT / 'macos/repack-zip.py'), str(archive))
            run('unzip', '-t', str(archive))
            extracted = temporary / 'zip'
            run('ditto', '-x', '-k', str(archive), str(extracted))
            self.assertEqual(app_files(APP), app_files(extracted / APP.name))
            run('codesign', '--verify', '--deep', '--strict', str(extracted / APP.name))
            tar = temporary / 'app.tar'
            run('tar', '--no-xattrs', '-C', str(APP.parent), '-cf', str(tar), APP.name)
            compressed = subprocess.run(['xz', '--arm64', '--lzma2=preset=9e,lc=2,lp=2', '-c', str(tar)],
                                        check=True, capture_output=True).stdout
            archive_xz = temporary / 'app.tar.xz'
            archive_xz.write_bytes(compressed)
            self.assertEqual(subprocess.run(['xz', '-dc', str(archive_xz)],
                                           check=True, capture_output=True).stdout, tar.read_bytes())
            print(f'ZIP bytes: {archive.stat().st_size}; tar.xz bytes: {len(compressed)}')


if __name__ == '__main__':
    unittest.main()
