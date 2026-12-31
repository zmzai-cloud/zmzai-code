#!/usr/bin/env python3
"""校验生成内容、站内链接与下载包。--live 额外核对线上包长度和 GitHub 发布页。"""
import argparse
import json
import re
import struct
import subprocess
import sys
from datetime import date
from html import escape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
PAGES = ['index.html', 'features.html', 'roadmap.html', 'why.html', 'changelog.html', 'download.html', '404.html']
EN_PAGES = ['en/index.html', 'en/why.html', 'en/features.html', 'en/roadmap.html', 'en/download.html']
REPO = 'https://github.com/zmzai-cloud/zmzai-code'
errors = []


class Links(HTMLParser):
    def __init__(self, page):
        super().__init__()
        self.page = page
        self.ids = set()
        self.urls = []
        self.refs = []
        self.feed((ROOT / page).read_text(encoding='utf-8'))

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if 'id' in attrs:
            if attrs['id'] in self.ids:
                errors.append(f'{self.page} 重复 id {attrs["id"]}')
            self.ids.add(attrs['id'])
        for key in ('href', 'src'):
            if key in attrs:
                self.urls.append(attrs[key])
        for key in ('aria-controls', 'data-copy'):
            if key in attrs:
                self.refs.append(attrs[key])


def require(valid, message):
    if not valid:
        errors.append(message)


def live(url, size=None):
    result = subprocess.run(
        ['curl', '-fsSI', '--retry', '3', '--retry-all-errors', '--max-time', '25', '--proto', '=https', '--location', '--max-redirs', '4', '--proto-redir', '=https', '-w', '%{http_code}', url],
        capture_output=True, text=True)
    if result.returncode or not result.stdout.endswith('200'):
        errors.append(f'线上链接不可用 {url} {result.stdout[-3:]} {result.stderr.strip()}')
        return
    if size is not None:
        require(re.search(rf'^content-length:\s*{size}\s*$', result.stdout, re.I | re.M),
                f'线上包长度与 release.json 不匹配 {url}')
    print('200', url)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true')
    args = parser.parse_args()
    subprocess.run([sys.executable, str(ROOT / 'scripts/sync-version.py'), '--check'], check=True)
    rel = json.loads((ROOT / 'release.json').read_text(encoding='utf-8'))
    version = rel['version']
    if version:
        require(re.fullmatch(r'\d+\.\d+\.\d+', version), '版本号格式不正确')
        require(date.fromisoformat(rel['release_date']), '发布日期格式不正确')
        require(re.fullmatch(r'[a-f0-9]{64}', rel['sha256']), '缺少有效的 SHA-256')
        require(type(rel['size']) is int and 0 < rel['size'] <= 2**31, '缺少有效的 ZIP 文件长度')
    filename = f'ZMZAI-Code-{version}-macOS-arm64.zip'
    download = f'{REPO}/releases/download/zmzai-code-v{version}/{filename}'
    win_download = f'{REPO}/releases/download/zmzai-code-v{version}/ZMZAI-Code-{version}-Windows-x64.zip'
    setup = bool(version and 'win_setup_size' in rel)
    setup_download = f'{REPO}/releases/download/zmzai-code-v{version}/ZMZAI-Code-{version}-Windows-x64-Setup.exe'
    downloads = [download, setup_download, win_download] if setup else [download, win_download]
    tag = f'{REPO}/releases/tag/zmzai-code-v{version}'
    pages = {name: Links(name) for name in PAGES + EN_PAGES}
    for name, page in pages.items():
        text = (ROOT / name).read_text(encoding='utf-8')
        if name in EN_PAGES:
            zh_name = name.removeprefix('en/')
            path = '/' if zh_name == 'index.html' else '/' + zh_name
            require(path in page.urls, f'{name} 缺少中文对应页')
            require('/en' + path in pages[zh_name].urls, f'{zh_name} 缺少英文对应页')
            require('lang="en"' in text, f'{name} 缺少英文语言标记')
        else:
            require(('下载客户端' if version else '即将上线') in text, f'{name} 发布状态错误')
        for must in ('ZMZAI Code', 'name="description"', 'og:image', 'apple-touch-icon',
                     f'/theme.css?v={rel["asset_rev"]}', f'/theme.js?v={rel["asset_rev"]}',
                     'name="robots" content="noindex"' if name == '404.html' else 'rel="canonical"',
                     '没有内容' if name == '404.html' else 'aria-current="page"'):
            require(must in text, f'{name} 缺少 {must}')
        for unwanted in ('data-page-node-id', 'lectern', 'harness', 'deepseek', '.dmg'):
            require(unwanted not in text.lower(), f'{name} 仍有旧内容 {unwanted}')
        if not version:
            for stale in ('/releases/', '.zip', 'downloadUrl', 'softwareVersion', '历史发布记录', '调试版', '1.0.0'):
                require(stale not in text, f'{name} 存在过期发布内容 {stale}')
        for ref in page.refs:
            require(ref in page.ids, f'{name} 引用不存在的控件 {ref}')
        for value in page.urls:
            target = urlsplit(value)
            if target.scheme or target.netloc:
                require(value in {*downloads, 'https://zmzai.cloud', REPO, REPO + '/issues', REPO + '/releases', REPO + '#readme'}
                        or value.startswith((rel['site_url']+'/', REPO + '/releases/tag/', REPO + '/tree/')),
                        f'{name} 未登记的站外链接 {value}')
                continue
            require(value.startswith(('/', '#')), f'{name} 站内链接须从根路径开始 {value}')
            stripped = target.path.removeprefix('/')
            path = (stripped + 'index.html' if stripped.endswith('/') else stripped) if target.path else name
            if path == '':
                path = 'index.html'
            require((ROOT / path).is_file(), f'{name} 缺失本地资源 {value}')
            if target.fragment:
                require(path in pages and target.fragment in pages[path].ids, f'{name} 锚点不存在 {value}')
    home = pages['index.html']
    if version:
        require(re.fullmatch(r'[a-f0-9]{64}', rel['win_sha256']), '缺少 Windows 校验值')
        require(type(rel['win_size']) is int and 0 < rel['win_size'] < 2**31, 'Windows 文件长度无效')
        for name in ('index.html', 'download.html', 'en/index.html', 'en/download.html'):
            expected = downloads[:2] + downloads if name.endswith('index.html') else downloads
            require([url for url in pages[name].urls if url in downloads] == expected,
                    f'{name} 下载入口缺失或顺序错误')
            text = (ROOT / name).read_text(encoding='utf-8')
            require(rel['win_sha256'] in text and rel['sha256'] in text, f'{name} 校验值错误')
            if setup:
                require(rel['win_setup_sha256'] in text, f'{name} Windows EXE 校验值错误')
            else:
                require('-Setup.exe' not in text, f'{name} 存在未发布的 Windows EXE 入口')
            if name.endswith('index.html'):
                schema = re.search(r'<script type="application/ld\+json">(.*?)</script>', text, re.S)
                require(schema and json.loads(schema[1]).get('downloadUrl') == downloads,
                        f'{name} 结构化数据中的下载地址不匹配')
        require(tag in pages['en/index.html'].urls and tag in pages['en/download.html'].urls, '英文发布说明未正确关联')
        require(tag in home.urls and tag in pages['changelog.html'].urls, '当前发布说明未正确关联')
        changelog = (ROOT / 'changelog.html').read_text(encoding='utf-8')
        require(bool(rel['release_note']) and escape(rel['release_note']) in changelog, '更新日志缺少当前发布说明')
        require('checksum' in home.ids and 'download' in home.ids, '缺少校验值或下载入口')
        guide = (ROOT / 'features.html').read_text(encoding='utf-8')
        for must in (filename, '回滚上一版本', 'ZMZAI 账号', 'Relay', '重启并更新', 'Apple Developer ID'):
            require(must in guide, f'使用文档缺少 {must}')
    for asset in re.findall(r'url\(/(fonts/[^)]+)\)', (ROOT / 'theme.css').read_text(encoding='utf-8')):
        require((ROOT / asset).is_file(), f'缺失字体 {asset}')
    og = (ROOT / 'og-image.png').read_bytes()
    require(struct.unpack('>II', og[16:24]) == (1200, 630), '分享图尺寸应为 1200 × 630')
    if version and args.live and not errors:
        live(download, rel['size'])
        live(win_download, rel['win_size'])
        if setup:
            live(setup_download, rel['win_setup_size'])
        live(tag)
    for error in errors:
        print('✗', error, file=sys.stderr)
    print(f'ZMZAI Code {version or "即将上线"} · {len(pages)} 页 · {len(errors)} 个问题')
    return int(bool(errors))


if __name__ == '__main__':
    sys.exit(main())
