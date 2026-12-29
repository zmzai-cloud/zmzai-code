"""Offline REL-07 check. Render synthetic releases in a disposable copy only."""
import argparse
from functools import partial
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
SHOT = 'diagram-1.3.png'
SHOT_SHA = 'f99b71355b7f8534c1a362657c2afb3774b0389a688c71c9ba7eb0ff56020bd4'
ZH = ('Mermaid', 'Tab', '手动发送', '默认开启', '计费', '本机', 'ZMZAI Go', '手机端')
EN = ('Mermaid', 'Tab', 'send', 'on by default', 'charges', 'this device', 'ZMZAI Go', 'phone')


def check_copy(path, terms):
    content = path.read_text(encoding='utf-8')
    for word in terms:
        if word not in content:
            raise ValueError(f'{path.name} 缺少 {word}')
    for leaked in ('conversation-fixture', '测试账号', 'mobile-light.png', 'mobile-dark.png', '/Users/', 'dist/validation-'):
        if leaked in content:
            raise ValueError(f'{path.name} 包含内部演练内容 {leaked}')


def check_ui(site):
    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(site))) as httpd:
        Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            env = dict(os.environ, NODE_PATH=str(ROOT / 'node_modules'),
                       SITE_URL=f'http://127.0.0.1:{httpd.server_port}')
            subprocess.run(['node', 'scripts/check-ui.cjs'], cwd=site, env=env, check=True)
        finally:
            httpd.shutdown()


def check_site(site, version, notes, ui):
    show = version == '1.3.0'
    release = site / 'release.json'
    data = json.loads(release.read_text(encoding='utf-8'))
    data.update(version=version, release_date='2026-12-29', release_note=notes if show else '旧版演练',
                size=100, win_size=200, sha256='1' * 64, win_sha256='2' * 64)
    release.write_text(json.dumps(data), encoding='utf-8')
    for script in ('sync-version.py', 'check-release.py'):
        subprocess.run([sys.executable, 'scripts/' + script], cwd=site, check=True)
    for page, terms in [('features.html', ZH), ('en/features.html', EN)]:
        if show:
            check_copy(site / page, terms + (SHOT,))
        else:
            content = (site / page).read_text(encoding='utf-8')
            if any(mark in content for mark in (SHOT, '推荐下一条回复', 'Suggested replies')):
                raise ValueError(f'{page} 在旧版或空版本提前展示了新功能')
    subprocess.run(['bash', 'scripts/package.sh'], cwd=site, check=True)
    with tarfile.open(site / 'site.tgz') as archive:
        names = archive.getnames()
        if (SHOT in names) != show or any(name.startswith(('desktop-', 'mobile-')) for name in names):
            raise ValueError('截图打包范围不符合当前版本')
        if show and sha256(archive.extractfile(SHOT).read()).hexdigest() != SHOT_SHA:
            raise ValueError('截图与已核对的候选图不一致')
    if ui:
        check_ui(site)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ui', action='store_true', help='also run the existing Chrome layout and interaction checks')
    options = parser.parse_args()
    check_copy(ROOT / 'README.md', ZH + (SHOT,))
    check_copy(ROOT / 'README.en.md', EN + (SHOT,))
    check_copy(ROOT / 'docs/usage.md', ZH + (SHOT, '确认允许跨渠道', '撤销跨渠道授权', '推荐下一条回复'))
    check_copy(ROOT / 'RELEASE_NOTES.md', ZH)
    # Use the release workflow's own reader and the client's length and count limits.
    notes = subprocess.check_output(['node', '--input-type=module', '-e', """
        import {readReleaseNotes} from './scripts/release.mjs';
        import contract from './electron/update-contract.cjs';
        const items = readReleaseNotes();
        contract.assertReleaseNotes({date:'2026-12-29',sections:[{title:'本次更新',items}]});
        console.log(items.join(' '));
    """], text=True, cwd=ROOT).strip()
    with tempfile.TemporaryDirectory() as temp:
        site = Path(temp) / 'website'
        shutil.copytree(ROOT / 'website', site,
                        ignore=shutil.ignore_patterns('_archive', '.ops', 'site.tgz', '__pycache__'))
        # Go back to the preceding version on the same copy to catch retained assets.
        for version in ('', '1.3.0', '1.2.4'):
            check_site(site, version, notes, options.ui)
        # A preview tag must never generate public download links.
        release = site / 'release.json'
        data = json.loads(release.read_text(encoding='utf-8'))
        for version in ('1.3.0-rc.12', '1.03.0', '1.3.０', '1.3.100000000'):
            data['version'] = version
            release.write_text(json.dumps(data), encoding='utf-8')
            preview = subprocess.run([sys.executable, 'scripts/sync-version.py'], cwd=site, capture_output=True, text=True)
            if preview.returncode == 0 or '官网只接受正式版本号' not in preview.stderr:
                raise ValueError(f'非正式版本号未被拒绝 {version}')
    print('REL-07 文案、更新说明、候选图、空版本、模拟正式版、回退与预发布拒绝均通过。仅限本地演练。')


if __name__ == '__main__':
    main()
