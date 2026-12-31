#!/usr/bin/env python3
"""将 pages/ 与 release.json 渲染到站点根目录。--check 只检查差异。"""
import argparse
import hashlib
import json
import re
import sys
import plistlib
import zipfile
from html import escape
from pathlib import Path
from string import Template

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / 'pages'
REPO = 'https://github.com/zmzai-cloud/zmzai-code'
META = {
    'index': ('桌面 AI 编程工作台', '打开本地项目，用中文交代任务：ZMZAI Code 在工作区里读代码、改文件、看差异、运行测试。使用 ZMZAI 账号与 Relay 模型，查看交互示例、实机记录与下载方式。'),
    'why': ('功能介绍', '在 ZMZAI Code 工作台里阅读代码、修改文件并独立验证结果，了解数据如何在本机和模型服务间流转。'),
    'features': ('快速上手', '下载安装 ZMZAI Code，登录 ZMZAI 账号，选择模型和工作区，检查文件变更、测试结果，更新或回滚应用。'),
    'roadmap': ('常见问题', '排查 ZMZAI Code 安装、登录、模型、工作区访问、任务超时和版本回滚问题。'),
    'changelog': ('更新日志', '查看 ZMZAI Code 最新版本的更新内容。'),
    'download': ('下载与安装', '下载 ZMZAI Code macOS 和 Windows 安装包，核对文件大小和 SHA-256，了解签名状态和安装步骤。'),
    '404': ('页面未找到', '返回 ZMZAI Code 首页或查看安装指南。'),
}
ICON = '''<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>'''


def read(name):
    return (PAGES / name).read_text(encoding='utf-8').strip()


def render():
    rel = json.loads((ROOT / 'release.json').read_text(encoding='utf-8'))
    version, site = rel['version'], rel['site_url']
    available = bool(version)
    # Match each numeric component of the stable tag in scripts/release.mjs.
    component = r'(?:0|[1-9][0-9]{0,7})'
    if available and not re.fullmatch(r'\.'.join([component] * 3), version):
        raise ValueError('官网只接受正式版本号')
    stable = tuple(map(int, version.split('.'))) if available else ()
    if not available:
        rel.update(release_date="", release_note="", size=0)
    # Presence in the verified manifest controls the choice, including rollbacks.
    setup = available and ('win_setup_size' in rel or 'win_setup_sha256' in rel)
    if setup and not (type(rel.get('win_setup_size')) is int and 0 < rel['win_setup_size'] < 2**31
                      and re.fullmatch(r'[a-f0-9]{64}', rel.get('win_setup_sha256') or '')):
        raise ValueError('Windows EXE 的大小或 SHA-256 无效')

    def template(name):
        content = re.sub(r'<!-- available -->(.*?)<!-- waiting -->(.*?)<!-- end -->',
                         lambda m: m[1] if available else m[2], read(name), flags=re.S)
        content = re.sub(r'<!-- setup -->(.*?)<!-- end setup -->',
                         lambda m: m[1] if setup else '', content, flags=re.S)
        if '<!-- setup' in content or '<!-- end setup' in content:
            raise ValueError(f'{name} Windows 安装版区段格式错误')
        # A website refresh can still target the previous stable release.
        content = re.sub(r'<!-- since (\d+\.\d+\.\d+) -->\n(.*?)<!-- end since -->\n',
                         lambda m: m[2] if stable >= tuple(map(int, m[1].split('.'))) else '',
                         content, flags=re.S)
        if '<!-- since' in content or '<!-- end since' in content:
            raise ValueError(f'{name} 版本区段格式错误')
        return Template(content)

    filename = f'ZMZAI-Code-{version}-macOS-arm64.zip'
    download = f'{REPO}/releases/download/zmzai-code-v{version}/{filename}'
    win_filename = f'ZMZAI-Code-{version}-Windows-x64.zip'
    win_download = f'{REPO}/releases/download/zmzai-code-v{version}/{win_filename}'
    win_primary_filename = f'ZMZAI-Code-{version}-Windows-x64-Setup.exe' if setup else win_filename
    win_primary_download = f'{REPO}/releases/download/zmzai-code-v{version}/{win_primary_filename}'
    downloads = [download, win_primary_download] + ([win_download] if setup else [])
    layout = template('layout.html')
    shared = dict(**rel, header_action=ICON+'下载' if available else '即将上线',
                  header_action_en=ICON+'Download' if available else 'Coming soon',
                  footer_action='下载客户端' if available else '即将上线',
                  footer_action_en='Download' if available else 'Coming soon',
                  repo=REPO, tag=f'{REPO}/releases/tag/zmzai-code-v{version}',
                  filename=filename, download=download, win_download=win_download, win_filename=win_filename,
                  win_primary_download=win_primary_download, win_primary_filename=win_primary_filename,
                  win_primary_mb=f'{rel["win_setup_size" if setup else "win_size"] / 1e6:.1f}' if available else '',
                  win_format='EXE' if setup else 'ZIP', win_edition='安装版' if setup else '便携版',
                  win_mb=f'{rel["win_size"] / 1e6:.1f}' if available else '', download_icon=ICON,
                  bytes=f'{rel["size"]:,}', mb=f'{rel["size"] / 1e6:.1f}')
    if not available:
        shared.setdefault('sha256', '')
        shared.setdefault('win_sha256', '')
    shared['release_note'] = escape(rel['release_note'])
    shared['artifact'] = template('artifact.html').substitute(**shared)
    links = []
    meta = META.copy()
    if not available:
        meta.update(index=(META['index'][0], 'ZMZAI Code 即将上线。了解如何用中文在本地项目里写代码、运行测试。'),
                    features=('快速上手', '了解 ZMZAI Code 的工作区、模型和任务操作。'),
                    changelog=('更新日志', 'ZMZAI Code 即将上线，发布后可在这里查看更新内容。'),
                    download=('即将上线', 'ZMZAI Code 即将上线。新版发布后将提供 Mac 和 Windows 安装包。'))
    en_meta = {
        'index': ('Desktop AI Coding Workbench', 'Open a local repo, describe the task, review visual diffs, and run tests with ZMZAI Code — available for Apple Silicon Mac and Windows x64.' if available else 'ZMZAI Code desktop AI coding workbench is coming soon for Apple Silicon Mac and Windows x64.'),
        'why': ('Overview', 'Learn how ZMZAI Code reads local code, shows visual diffs, runs tests, and protects your data.'),
        'features': ('Quick Start', 'Install ZMZAI Code, open a local workspace, review changes, and verify tests.'),
        'roadmap': ('FAQ', 'Answers to common questions about platforms, privacy, models, and releases for ZMZAI Code.'),
        'download': ('Download', 'Download ZMZAI Code for Apple Silicon Mac and Windows x64 and verify SHA-256 checksums.'),
    }
    for key, (heading, desc) in meta.items():
        home = key == 'index'
        title = 'ZMZAI Code · ' + heading if home else heading + ' · ZMZAI Code'
        url = site + ('/' if home else f'/{key}.html')
        if key == '404':
            canonical = '<meta name="robots" content="noindex">'
        else:
            canonical = f'<link rel="canonical" href="{url}">'
            modified = f'<lastmod>{rel["release_date"]}</lastmod>' if available else ''
            links.append(f'  <url><loc>{url}</loc>{modified}</url>')
        nav = []
        for item, (label, _) in META.items():
            if item in ('404', 'index', 'download'):
                continue
            active = ' aria-current="page"' if key == item else ''
            nav.append(f'      <a href="/{item}.html"{active}>{label}</a>')
        schema = ''
        if home:
            schema = '<script type="application/ld+json">\n' + json.dumps({
                '@context': 'https://schema.org', '@type': 'SoftwareApplication',
                'name': 'ZMZAI Code', 'applicationCategory': 'DeveloperApplication',
                'operatingSystem': ['macOS (Apple Silicon)', 'Windows x64'], 'url': url, 'description': desc,
                'sameAs': [REPO],
                **({'softwareVersion': version, 'datePublished': rel['release_date'],
                    'downloadUrl': downloads} if available else {}),
            }, indent=2, ensure_ascii=False) + '\n</script>'
        yield f'{key}.html', layout.substitute(
            **shared, page=key, title=title, description=desc, url=url, schema=schema, canonical=canonical,
            en_path=f'/en/{key}.html' if key in en_meta and not home else '/en/',
            nav='\n'.join(nav), active_home=' aria-current="page"' if home else '',
            active_download=' aria-current="page"' if key == 'download' else '',
            body=template(f'{key}.html').substitute(**shared)) + '\n'
    en_layout = template('layout-en.html')
    for key, (heading, en_desc) in en_meta.items():
        home = key == 'index'
        en_url = f'{site}/en/' if home else f'{site}/en/{key}.html'
        zh_path = '/' if home else f'/{key}.html'
        zh_url = f'{site}{zh_path}'
        en_title = 'ZMZAI Code · ' + heading if home else f'{heading} · ZMZAI Code'
        en_modified = f'<lastmod>{rel["release_date"]}</lastmod>' if available else ''
        links.append(f'  <url><loc>{en_url}</loc>{en_modified}</url>')
        en_nav = []
        for item, (label, _) in en_meta.items():
            if item in ('index', 'download'):
                continue
            active = ' aria-current="page"' if key == item else ''
            en_nav.append(f'      <a href="/en/{item}.html"{active}>{label}</a>')
        en_schema = ''
        if home:
            en_schema = '<script type="application/ld+json">\n' + json.dumps({
                '@context': 'https://schema.org', '@type': 'SoftwareApplication',
                'name': 'ZMZAI Code', 'applicationCategory': 'DeveloperApplication',
                'operatingSystem': ['macOS (Apple Silicon)', 'Windows x64'], 'url': en_url, 'description': en_desc,
                'inLanguage': 'en', 'sameAs': [REPO],
                **({'softwareVersion': version, 'datePublished': rel['release_date'],
                    'downloadUrl': downloads} if available else {}),
            }, indent=2, ensure_ascii=False) + '\n</script>'
        yield f'en/{key}.html', en_layout.substitute(
            **shared, page=key, title=en_title, description=en_desc,
            url=en_url, zh_url=zh_url, zh_path=zh_path, schema=en_schema,
            canonical=f'<link rel="canonical" href="{en_url}">',
            nav='\n'.join(en_nav),
            active_home=' aria-current="page"' if home else '',
            active_download=' aria-current="page"' if key == 'download' else '',
            body=template(f'en-{key}.html').substitute(**shared)) + '\n'
    yield 'sitemap.xml', '\n'.join(['<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', *links, '</urlset>', ''])
    yield 'robots.txt', f'User-agent: *\nAllow: /\n\nSitemap: {site}/sitemap.xml\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--artifact', type=Path, help='从对应的发布 ZIP 写入校验值及大小')
    args = parser.parse_args()
    check = args.check
    if args.artifact:
        if check:
            parser.error('--check 不能与 --artifact 同时使用')
        data = ROOT / 'release.json'
        rel = json.loads(data.read_text(encoding='utf-8'))
        version = rel['version']
        if args.artifact.name != f'ZMZAI-Code-{version}-macOS-arm64.zip':
            parser.error('包名与 release.json 中的当前版本不一致')
        try:
            with zipfile.ZipFile(args.artifact) as package:
                info = plistlib.loads(package.read('ZMZAI Code.app/Contents/Info.plist'))
        except (OSError, KeyError, zipfile.BadZipFile, plistlib.InvalidFileException):
            parser.error('安装包不完整或缺少应用信息')
        if info.get('CFBundleIdentifier') != 'cloud.zmzai.code' or info.get('CFBundleShortVersionString') != version or info.get('CFBundleDisplayName') != 'ZMZAI Code':
            parser.error('应用版本或显示名与发布说明不一致')
        with args.artifact.open('rb') as stream:
            sha256 = hashlib.sha256()
            for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                sha256.update(chunk)
            rel.update(sha256=sha256.hexdigest(), size=stream.tell())
        data.write_text(json.dumps(rel, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    changed = False
    for filename, result in render():
        target = ROOT / filename
        if target.exists() and target.read_text(encoding='utf-8') == result:
            continue
        changed = True
        print('需要更新' if check else '更新', filename)
        if not check:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(result, encoding='utf-8')
    return int(check and changed)


if __name__ == '__main__':
    sys.exit(main())
