"""Exercise release gating with synthetic files and a fake gh; never publishes."""
import hashlib, os, pathlib, subprocess, tempfile, unittest
SCRIPT = pathlib.Path(__file__).with_name('publish-release.sh').resolve()
class ReleaseTests(unittest.TestCase):
    def run_fixture(self, missing=False, corrupt=False, published=False):
        with tempfile.TemporaryDirectory() as temp:
            root=pathlib.Path(temp)
            for folder in ['release/windows','release/macos','bin']: (root/folder).mkdir(parents=True)
            files=['release/windows/app-setup.exe','release/windows/app.msi','release/macos/app.dmg']
            for file in files: (root/file).write_bytes(b'fixture')
            (root/'release/windows/SHA256SUMS.txt').write_text(''.join(hashlib.sha256(b'fixture').hexdigest()+'  '+pathlib.Path(f).name+'\n' for f in files[:2]))
            if missing: (root/files[2]).unlink()
            if corrupt: (root/files[0]).write_bytes(b'changed')
            gh=root/'bin/gh'
            gh.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$CALLS"
if [[ "$1 $2" == "release view" ]]; then
 if [[ "$PUBLISHED" == 1 ]]; then echo false; exit 0; else exit 1; fi
fi
if [[ "$1" == api ]]; then echo "$GITHUB_SHA"; fi
'''); gh.chmod(0o755)
            # macOS has shasum rather than GNU sha256sum.
            sha=root/'bin/sha256sum'; sha.write_text('#!/bin/sh\nexec shasum -a 256 "$@"\n'); sha.chmod(0o755)
            env={**os.environ,'LC_ALL':'C','LANG':'C','LC_CTYPE':'C','PATH':str(root/'bin')+os.pathsep+os.environ['PATH'],'CALLS':str(root/'calls'),'PUBLISHED':str(int(published)), 'GITHUB_SHA':'a'*40,'GITHUB_RUN_NUMBER':'4','GITHUB_REPOSITORY':'fixture/repo','GITHUB_RUN_ID':'5'}
            result=subprocess.run(['bash',str(SCRIPT)],cwd=root,env=env,capture_output=True,text=True)
            calls=(root/'calls').read_text() if (root/'calls').exists() else ''
            return result,calls
    def test_missing_platform_never_publishes(self):
        r,c=self.run_fixture(missing=True); self.assertNotEqual(r.returncode,0); self.assertEqual(c,'')
    def test_corrupt_download_never_publishes(self):
        r,c=self.run_fixture(corrupt=True); self.assertNotEqual(r.returncode,0); self.assertEqual(c,'')
    def test_uploads_all_assets_before_publish(self):
        r,c=self.run_fixture(); self.assertEqual(r.returncode,0,r.stderr)
        self.assertLess(c.index('release upload'),c.index('release edit'))
        for asset in ['app-setup.exe','app.msi','app.dmg','BUILD.txt','SHA256SUMS.txt']: self.assertIn(asset,c)
        self.assertIn('--draft=false --latest=true',c)
    def test_published_release_is_immutable(self):
        r,c=self.run_fixture(published=True); self.assertEqual(r.returncode,0,r.stderr); self.assertNotIn('release upload',c)
if __name__=='__main__': unittest.main()
