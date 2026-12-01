"""Rebuild the current Insight from its PDF and assets/insights/current.json.

Requires pdfplumber and Pillow. Run from any directory:
    python scripts/build-insights.py
Review the generated article against the source PDF before deploying a new issue.
"""
from pathlib import Path
import html
import json
import re
import pdfplumber
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DATA = json.loads((ROOT / 'assets/insights/current.json').read_text(encoding='utf-8'))
PDF = ROOT / DATA['pdf']


def clean(value):
    # This PDF's embedded font maps some numeric en dashes to U+FFFD.
    return re.sub(r'\s+', ' ', (value or '').replace('\ufffd', '–').replace('-\n','-').replace('–\n','–')).strip()


def esc(value):
    return html.escape(str(value), quote=True)


def join_lines(lines):
    result = ''
    for line in lines:
        # Preserve intentional compound hyphens; remove only soft hyphens.
        result += ('' if result.endswith(('-', '–', '\u00ad')) else ' ') + line
        result = result.replace('\u00ad', '')
    return clean(result)


def blocks_from_pdf():
    blocks = []
    with pdfplumber.open(PDF) as document:
        pages = len(document.pages)
        for page_index, page in enumerate(document.pages[1:], 2):
            tables = page.find_tables()
            items = []
            for line in page.extract_text_lines():
                if line['top'] < 50 or line['bottom'] > page.height - 50:
                    continue
                if any(t.bbox[1] - 1 <= line['top'] and line['bottom'] <= t.bbox[3] + 1 for t in tables):
                    continue
                chars = line.get('chars', [])
                size = max((c['size'] for c in chars), default=0)
                font = chars[0]['fontname'] if chars else ''
                text = clean(line['text'])
                if re.fullmatch(r'SECTION [A-Z]|REFERENCES', text):
                    continue
                role = 'p'
                if text == 'Executive Summary' or size >= 13.5:
                    role = 'h2'
                elif size >= 11.9:
                    role = 'h3'
                elif size >= 10.9 and 'Bold' in font:
                    role = 'h4'
                elif 'LiberationSerif-Italic' in font:
                    role = 'quote'
                elif size < 9 and 'Italic' in font:
                    role = 'source'
                elif text.isupper() and not any(c.isdigit() for c in text):
                    role = 'h3'
                elif text.startswith('▪'):
                    role = 'bullet'
                    text = text.lstrip('▪ ').strip()
                items.append({'role': role, 'text': text, 'top': line['top'], 'bottom': line['bottom'], 'x0': line['x0'], 'page': page_index})
            for table in tables:
                items.append({'role': 'table', 'rows': [[clean(c) for c in row] for row in table.extract()], 'top': table.bbox[1], 'bottom': table.bbox[3]})
            items.sort(key=lambda x: x['top'])
            pending = None
            for item in items:
                role = item['role']
                if pending and role == 'p' and pending['role'] == 'bullet' and item['top'] - pending['bottom'] < 8 and item['x0'] >= pending['x0'] - 1:
                    role = 'bullet'
                continuation = pending and role == pending['role'] and role not in ('h2','h3','h4','table') and item['top'] - pending['bottom'] < (7 if role == 'p' else 8)
                # A bullet glyph always begins a new list item.
                if item['role'] == 'bullet':
                    continuation = False
                if continuation:
                    pending['lines'].append(item['text'])
                    pending['bottom'] = item['bottom']
                else:
                    if pending:
                        pending['text'] = join_lines(pending.pop('lines'))
                        blocks.append(pending)
                    if role == 'table':
                        blocks.append(item)
                        pending = None
                    else:
                        pending = dict(item, role=role, lines=[item['text']])
            if pending:
                pending['text'] = join_lines(pending.pop('lines'))
                blocks.append(pending)
    # Join paragraphs that run across a page break.
    merged = []
    for block in blocks:
        if merged and block['role'] == merged[-1]['role'] == 'p' and block['page'] != merged[-1]['page'] and not re.search(r'[.!?:;”\"]$', merged[-1]['text']):
            merged[-1]['text'] += ' ' + block['text']
        else:
            merged.append(block)
    return merged, pages


def article_markup(blocks):
    output, toc = [], []
    section_open = list_open = False
    current_heading = 'Report data'
    section_id = ''
    tables = 0
    short_titles = {'a':'The 2026 reset', 'b':'The used device opportunity', 'c':'Supply corridors', 'd':'US devices & the Dubai scenario', 'e':'Hubs, labor & parts', 'f':'Country deep dives', 'g':'Regulation & compliance', 'h':'Financing & trust', 'i':'Outlook for 2027 and 2028'}
    for block in blocks:
        role = block['role']
        text = block.get('text','')
        if list_open and role != 'bullet':
            output.append('</ul>')
            list_open = False
        if role == 'h2':
            if section_open:
                output.append('</section>')
            match = re.match(r'([A-I])\. ', text)
            section_id = 'section-' + match[1].lower() if match else ('references' if text.startswith('Sources') else 'executive-summary')
            title = re.sub(r'^[A-I]\. ', '', text)
            toc.append((section_id, short_titles.get(match[1].lower(), title) if match else title))
            output.append(f'<section class="insight-section{" insight-references" if section_id == "references" else ""}" id="{section_id}" data-insight-section="{esc(title)}"><h2>{esc(title)}</h2>')
            section_open = True
            current_heading = title
        elif role in ('h3','h4'):
            if role == 'h4' and section_id == 'section-f':
                role = 'h3'
            current_heading = re.sub(r'^[A-I]\d+\. ', '', text)
            output.append(f'<{role}>{esc(current_heading)}</{role}>')
        elif role == 'table':
            tables += 1
            rows = block['rows']
            label = esc(current_heading + ': data table')
            output.append(f'<div class="insight-table-wrap" role="region" aria-label="{label}" tabindex="0"><table class="insight-table"><caption class="sr-only">{label}</caption><thead><tr>')
            output.extend(f'<th scope="col">{esc(cell)}</th>' for cell in rows[0])
            output.append('</tr></thead><tbody>')
            for row in rows[1:]:
                output.append('<tr>')
                output.extend(f'<th scope="row">{esc(cell)}</th>' if i == 0 else f'<td>{esc(cell)}</td>' for i,cell in enumerate(row))
                output.append('</tr>')
            output.append('</tbody></table></div>')
        elif role == 'bullet':
            if not list_open:
                output.append('<ul>')
                list_open = True
            emphasized = re.match(r'^(.+?[.:])\s+(.+)$', text)
            content = f'<strong>{esc(emphasized[1])}</strong> {esc(emphasized[2])}' if emphasized else esc(text)
            output.append(f'<li>{content}</li>')
        elif role == 'quote':
            output.append(f'<blockquote>{esc(text)}</blockquote>')
        else:
            output.append(f'<p{" class=\"insight-source\"" if role == "source" else ""}>{esc(text)}</p>')
    if list_open:
        output.append('</ul>')
    if section_open:
        output.append('</section>')
    return '\n'.join(output), toc, tables


def download(label='Download PDF', cls='btn btn-primary'):
    return f'<a class="{cls}" href="{esc(DATA["pdf"])}" download="{esc(DATA["sourceFileName"])}" data-insight-event="pdf_download" data-insight-label="{esc(DATA["title"])}" data-insight-origin="current">{label}</a>'


def build():
    blocks, pages = blocks_from_pdf()
    article, toc, tables = article_markup(blocks)
    base = (ROOT / 'about.html').read_text(encoding='utf-8')
    header = re.search(r'<header\b.*?</header>', base, re.S)[0]
    header = re.sub(r' aria-current="page"', '', header)
    if 'href="insights.html"' not in header:
        header = header.replace('<li><a class="nav-link" href="about.html">', '<li><a class="nav-link" href="insights.html">Insights</a></li>\n        <li><a class="nav-link" href="about.html">')
    header = header.replace('href="insights.html"', 'href="insights.html" aria-current="page"')
    footer = re.search(r'<footer\b.*?</footer>', base, re.S)[0]
    if 'href="insights.html"' not in footer:
        footer = footer.replace('<li><a href="about.html">', '<li><a href="insights.html">Insights</a></li>\n          <li><a href="about.html">')
    toc_html = ''.join(f'<li><a href="#{key}" data-insight-event="section_navigation" data-insight-label="{esc(label)}">{esc(label)}</a></li>' for key,label in toc)
    stats = ''.join(f'<div class="insight-stat"><dt>{esc(s["label"])}</dt><dd{" class=\"negative\"" if s.get("negative") else ""}>{esc(s["value"])}</dd><dd class="insight-stat-detail">{esc(s["detail"])}<small>{esc(s["source"])}</small></dd></div>' for s in DATA.get('stats',[]))
    kb = round(PDF.stat().st_size / 1024)
    minutes = max(1,round(sum(len(b.get('text','').split()) for b in blocks)/220))
    title = esc(DATA['title']).replace('Insights', '<span class="text-red">Insights.</span>')
    schema = {'@context':'https://schema.org','@type':'Article','headline':DATA['title'],'description':DATA['description'],'datePublished':DATA['date'],'author':{'@type':'Person','name':DATA['author']},'publisher':{'@type':'Organization','name':'Intelegistics, Inc.'},'inLanguage':'en','encoding':{'@type':'MediaObject','encodingFormat':'application/pdf','contentUrl':DATA['pdf']}}
    markup = f'''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Insights | {esc(DATA['title'])} | Intelegistics</title>
  <meta name="description" content="{esc(DATA['description'])}">
  <meta name="theme-color" content="#0f141b">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Intelegistics, Inc.">
  <meta property="og:title" content="{esc(DATA['title'])}">
  <meta property="og:description" content="{esc(DATA['description'])}">
  <link rel="icon" type="image/png" href="assets/img/favicon.png">
  <link rel="apple-touch-icon" href="assets/img/apple-touch-icon.png">
  <link rel="preload" href="assets/fonts/exo-2-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="assets/css/style.css">
  <link rel="stylesheet" href="assets/css/insights.css">
  <script type="application/ld+json">{json.dumps(schema).replace('</','<\\/')}</script>
</head>
<body data-insight-id="{esc(DATA['slug'])}" data-current-pdf="{esc(DATA['sourceFileName'])}">
<a class="skip-link" href="#main">Skip to content</a>
{header}
<div class="insight-progress" aria-hidden="true"></div>
<main id="main">
<section class="insights-hero" aria-labelledby="insight-title">
  <div class="container">
    <div class="insights-topline"><span class="eyebrow">Insights · {esc(DATA['edition'])}</span><a href="#archive" data-insight-event="archive_navigation">Past editions</a></div>
    <div class="insight-intro">
      <div>
        <h1 id="insight-title">{title}</h1>
        <p class="insight-subtitle">{esc(DATA['subtitle'])}</p>
        <div class="insight-byline"><strong>{esc(DATA['author'])}</strong><span>{esc(DATA['authorRole'])}</span></div>
        <div class="insight-byline"><span>Report dated {esc(DATA['reportDate'])}</span><span>{minutes} minute read</span></div>
        <div class="btn-row">{download()}<a class="btn btn-ghost" href="#executive-summary" data-insight-event="section_navigation" data-insight-label="Executive Summary">Read the Insight</a></div>
        <p class="insight-file-note">Original report · {pages} pages · PDF · {kb} KB</p>
      </div>
      <a class="insight-cover" href="{esc(DATA['pdf'])}" target="_blank" rel="noopener" data-insight-event="pdf_view" data-insight-label="{esc(DATA['title'])}" data-insight-origin="current" aria-label="Open the original PDF in a new tab"><img src="{esc(DATA['cover'])}" alt="Cover of {esc(DATA['title'])}" width="600" height="776" fetchpriority="high"></a>
    </div>
    <dl class="insight-stats">{stats}</dl>
  </div>
</section>
<div class="insights-reading">
  <div class="container insights-layout">
    <aside class="insight-sidebar" aria-label="Report navigation"><h2>In this Insight</h2><nav aria-label="Insight sections"><ul class="insight-toc">{toc_html}<li><a href="#archive" data-insight-event="archive_navigation">Previous Insights</a></li></ul></nav>{download('Download PDF','btn btn-ghost btn-sm')}</aside>
    <article class="insight-article" aria-labelledby="insight-title">
      {article}
      <div class="insight-endnote"><h2>Keep the complete report.</h2><p>Download the original Insight to save, print or share with your team.</p><div class="btn-row">{download()}<a class="btn btn-ghost" href="#archive" data-insight-event="archive_navigation">Explore past editions</a></div></div>
    </article>
  </div>
</div>
<section class="insights-archive" id="archive" aria-labelledby="archive-title">
  <div class="container">
    <div class="archive-heading"><div><span class="eyebrow">The archive</span><h2 id="archive-title">Previous Insights</h2><p>Earlier perspectives on device lifecycles, reverse logistics and secondary markets.</p></div><a class="archive-folder" href="https://drive.google.com/drive/folders/1ONkUw6IOaDPPO5oaEi9CySq5jRMnmeyf" target="_blank" rel="noopener" data-insight-event="archive_folder_open">Browse the PDF collection</a></div>
    <label class="archive-search" hidden>Find an Insight<input id="archive-search" type="search" placeholder="Search past editions" aria-controls="archive-list" autocomplete="off"></label>
    <p class="archive-status" id="archive-status" role="status" aria-live="polite">Browse the PDF collection for earlier editions.</p>
    <ul class="archive-list" id="archive-list" aria-label="Previous Insight downloads"></ul>
    <noscript><p class="archive-status">Browse and download previous editions from <a href="https://drive.google.com/drive/folders/1ONkUw6IOaDPPO5oaEi9CySq5jRMnmeyf">the Insights PDF collection</a>.</p></noscript>
  </div>
</section>
<section class="insight-consult"><div class="container"><div><h2>Put the insight into practice.</h2><p>Talk with Intelegistics about what these shifts mean for your business.</p></div><a class="btn btn-primary" href="contact.html" data-insight-event="insight_contact">Start a conversation</a></div></section>
</main>
{footer}
<script src="assets/js/main.js"></script>
<script src="assets/js/preload.js" defer></script>
<script src="assets/js/track.js" defer></script>
<script src="assets/js/insights.js" defer></script>
</body>
</html>
'''
    (ROOT / 'insights.html').write_text(markup, encoding='utf-8')
    print(f'Built insights.html: {pages} PDF pages, {len(toc)} sections, {tables} tables, {minutes} minute read.')
    return pages


if __name__ == '__main__':
    build()
