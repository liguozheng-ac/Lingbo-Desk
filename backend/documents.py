"""Bounded local document extraction and Markdown-to-Word export."""
import json
import re
import sys
import unicodedata
from pathlib import Path
from zipfile import ZipFile


def extract(source):
    suffix = source.suffix.lower()
    if suffix in ('.txt', '.md'):
        raw = source.read_bytes()
        try:
            text = raw.decode('utf-8-sig')
        except UnicodeDecodeError:
            text = raw.decode('gb18030')
        if '\x00' in text:
            raise ValueError('不是有效文本文件')
        return text
    if suffix == '.docx':
        with ZipFile(source) as package:
            if sum(item.file_size for item in package.infolist()) > 40 * 1024 * 1024:
                raise ValueError('Word 解压后过大')
        from docx import Document
        from docx.table import Table
        from docx.text.paragraph import Paragraph
        document = Document(source)
        lines = []
        for child in document.element.body.iterchildren():
            if child.tag.endswith('}p'):
                lines.append(Paragraph(child, document).text)
            elif child.tag.endswith('}tbl'):
                lines.extend(' | '.join(cell.text for cell in row.cells) for row in Table(child, document).rows)
        return '\n'.join(lines)
    if suffix == '.pdf':
        from pypdf import PdfReader
        document = PdfReader(source)
        if document.is_encrypted or len(document.pages) > 100:
            raise ValueError('PDF 超过 100 页或需要密码')
        text = '\n'.join(page.extract_text() or '' for page in document.pages)
        if len(text.strip()) < 10:
            raise ValueError('PDF 未提取到文字，扫描件暂不支持 OCR')
        return text
    raise ValueError('仅支持 md、txt、docx 和文字型 PDF')


def export(source, output, manifest=None, audit=None, verify=False):
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor
    document = Document()
    section = document.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.top_margin = section.bottom_margin = Cm(2.2)
    section.left_margin = section.right_margin = Cm(2.5)
    # The bundled python-docx template contains legacy Courier references, even in unused styles.
    for fonts in document.styles.element.xpath('.//w:rFonts'):
        for attribute, value in list(fonts.attrib.items()):
            if value == 'Courier':
                fonts.set(attribute, 'Courier New')
    for part in document.part.related_parts.values():
        if str(part.partname) == '/word/fontTable.xml':
            from lxml import etree
            root = etree.fromstring(part.blob)
            for font in root:
                if font.get(qn('w:name')) == 'Courier':
                    font.set(qn('w:name'), 'Courier New')
            part._blob = etree.tostring(root, xml_declaration=True, encoding='UTF-8', standalone=True)
    for name, size in [('Normal', 11), ('Title', 22), ('Heading 1', 16), ('Heading 2', 13), ('Heading 3', 12)]:
        style = document.styles[name]
        style.font.name = 'Microsoft YaHei'
        style.font.size = Pt(size)
        style.font.color.rgb = RGBColor(0, 0, 0)
        style.element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'), 'Microsoft YaHei')
        style.paragraph_format.space_after = Pt(8)
        style.paragraph_format.line_spacing = 1.25
        for border in list(style.element.xpath('.//w:pBdr')):
            border.getparent().remove(border)
    title_added = False
    table_rows = []
    def inline(paragraph, text):
        for index, part in enumerate(re.split(r'\*\*(.*?)\*\*', text)):
            run = paragraph.add_run(part.replace('`', ''))
            run.bold = bool(index % 2)
    def text_width(text):
        return sum(2 if unicodedata.east_asian_width(c) in ('W', 'F') else 1 for c in text)
    def flush_table():
        if not table_rows:
            return
        # Full hashes are provenance, not comparison values. Keep them verbatim in full-width paragraphs.
        hashes = [row for row in table_rows[1:] if len(row) > 1 and all(re.fullmatch(r'[a-fA-F0-9]{64}', text.strip('` ')) for text in row[1:])]
        rows = [row for row in table_rows if row not in hashes]
        quote = rows[0] == ['核对项', '人民币报价', '日元报价']
        columns = max(len(row) for row in table_rows)
        table = document.add_table(rows=0, cols=columns)
        table.autofit = False
        available = section.page_width - section.left_margin - section.right_margin
        scores = [max(6, min(36, max(text_width(row[column]) if column < len(row) else 0 for row in rows))) for column in range(columns)]
        header_sizes = [text_width(rows[0][column]) if column < len(rows[0]) else 0 for column in range(columns)]
        minimums = [Cm(max(1.2, min(3, 1 + 0.14 * size))) for size in header_sizes]
        if sum(minimums) >= available:
            widths = [int(available / columns)] * columns
        else:
            extra = available - sum(minimums)
            widths = [int(minimum + extra * score / sum(scores)) for minimum, score in zip(minimums, scores)]
        widths[-1] += available - sum(widths)
        for column, width in zip(table.columns, widths):
            column.width = width
        for index, row in enumerate(rows):
            emphasis = quote and row[0] in ('含运费小计', '折合人民币')
            cells = table.add_row().cells
            for column, text in enumerate(row):
                inline(cells[column].paragraphs[0], text)
            tr_properties = table.rows[-1]._tr.get_or_add_trPr()
            if index == 0:
                tr_properties.append(OxmlElement('w:tblHeader'))
            if all(len(text) < 200 for text in row):
                tr_properties.append(OxmlElement('w:cantSplit'))
            for column, cell in enumerate(cells):
                cell.width = widths[column]
                cell.vertical_alignment = 1
                for paragraph in cell.paragraphs:
                    paragraph.paragraph_format.space_before = Pt(0)
                    paragraph.paragraph_format.space_after = Pt(3)
                    paragraph.paragraph_format.line_spacing = 1.1
                    paragraph.paragraph_format.keep_with_next = index == 0
                    for run in paragraph.runs:
                        run.font.size = Pt(10.5)
                        if index == 0 or emphasis:
                            run.bold = True
                        if quote and (index == 0 or emphasis):
                            run.font.color.rgb = RGBColor.from_string('FFFFFF' if index == 0 else '085F61')
                properties = cell._tc.get_or_add_tcPr()
                shading = OxmlElement('w:shd')
                fill = 'E8EEF5' if index == 0 else 'FFFFFF'
                if quote:
                    fill = '183452' if index == 0 else 'DBF4F0' if emphasis else 'F4F7FB' if index % 2 else 'FFFFFF'
                shading.set(qn('w:fill'), fill)
                properties.append(shading)
                borders = OxmlElement('w:tcBorders')
                for edge in ('top', 'left', 'bottom', 'right'):
                    border = OxmlElement('w:' + edge)
                    for key, value in [('val', 'single'), ('sz', '4'), ('color', 'D9D9D9')]:
                        border.set(qn('w:' + key), value)
                    borders.append(border)
                properties.append(borders)
                margins = OxmlElement('w:tcMar')
                for edge in ('top', 'left', 'bottom', 'right'):
                    margin = OxmlElement('w:' + edge)
                    margin.set(qn('w:w'), '100')
                    margin.set(qn('w:type'), 'dxa')
                    margins.append(margin)
                properties.append(margins)
        table_rows.clear()
        gap = document.add_paragraph()
        gap.paragraph_format.space_after = Pt(3)
        gap.paragraph_format.line_spacing = 1
        gap.add_run().font.size = Pt(2)
        for row in hashes:
            for column, value in enumerate(row[1:], 1):
                label = rows[0][column] if column < len(rows[0]) else str(column)
                paragraph = document.add_paragraph(f'{row[0].strip("` ")} · {label}：{value.strip("` ")}')
                paragraph.paragraph_format.space_after = Pt(4)
                paragraph.paragraph_format.line_spacing = 1.1
                for run in paragraph.runs:
                    run.font.size = Pt(9)
    separate_table = False
    for line in source.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or re.fullmatch(r'[-*_]{3,}', line):
            if table_rows:
                flush_table()
                separate_table = True
            continue
        if line.startswith('|') and line.endswith('|'):
            if separate_table:
                # Word may combine two adjacent tables unless a paragraph separates them.
                spacer = document.add_paragraph()
                spacer.paragraph_format.space_after = Pt(0)
                spacer.paragraph_format.line_spacing = Pt(4)
                separate_table = False
            parts = [part.strip() for part in line.strip('|').split('|')]
            if not all(re.fullmatch(r':?-+:?', part) for part in parts):
                table_rows.append(parts)
            continue
        flush_table()
        separate_table = False
        heading = re.match(r'^(#{1,6})\s+(.*)', line)
        if heading:
            text = re.sub(r'[*_`]', '', heading[2])
            if len(heading[1]) == 1 and not title_added:
                document.add_paragraph(text, 'Title')
                title_added = True
            else:
                document.add_heading(text, min(max(len(heading[1]) - 1, 1), 3))
            continue
        paragraph = document.add_paragraph()
        inline(paragraph, line)
        paragraph.paragraph_format.widow_control = True
    flush_table()
    if audit:
        check = json.loads(Path(audit).read_text(encoding='utf-8'))
        document.add_heading('来源校验说明', 1)
        document.add_paragraph('引用检查存在待复核项，请结合原文检查下列提示。' if check['status'] != 'references_resolved' else '报告中的来源编号均可解析到资料。编号可追溯不代表结论已经核实。')
        for finding in check['findings'][:20]:
            document.add_paragraph(finding['message'])
        document.add_paragraph(check['scope'])
    if manifest:
        entries = json.loads(Path(manifest).read_text(encoding='utf-8'))['entries']
        document.add_heading('资料来源', 1)
        for entry in entries:
            if entry.get('kind') == 'web':
                lines = [f"[{entry['source']}] {entry.get('title', '')}（{entry['name']}）", '原始链接：' + entry['url']]
                if entry.get('finalUrl') != entry['url']:
                    lines.append('读取地址：' + entry.get('finalUrl', ''))
                lines.extend(['读取时间：' + entry.get('fetchedAt', '') + '（UTC）', '正文快照 SHA-256：' + entry['sha256']])
                for index, line in enumerate(lines):
                    paragraph = document.add_paragraph(line)
                    paragraph.paragraph_format.keep_with_next = index < len(lines) - 1
                    paragraph.paragraph_format.space_after = Pt(4)
                    paragraph.paragraph_format.line_spacing = 1.1
                    for run in paragraph.runs:
                        run.font.size = Pt(10)
            else:
                document.add_paragraph(f"[{entry['source']}] {entry['name']}")
    document.core_properties.author = ''
    document.core_properties.title = '资料整理报告'
    document.core_properties.comments = ''
    document.save(output)
    if verify:
        # Reopen the actual package, including table cells, before releasing it.
        def body_text(doc):
            return [node.text for node in doc.element.body.xpath('.//w:t')]
        rendered = body_text(document)
        if not any((part or '').strip() for part in rendered) or body_text(Document(output)) != rendered:
            raise ValueError('Word 正文回读不一致或为空')


if __name__ == '__main__':
    operation, source, output = sys.argv[1:4]
    if operation in ('extract', 'extract-window', 'extract-check'):
        text = extract(Path(source))
        if not text.strip():
            raise ValueError('未提取到可用正文')
        maximum = 60000 if operation == 'extract' else 1000000
        if len(text) > maximum:
            raise ValueError(f'单份资料正文超过 {maximum} 字符')
        value = {'text': text}
        if operation == 'extract-window':
            offset, limit = map(int, sys.argv[4:6])
            if not 0 <= offset <= len(text) or not 1 <= limit <= 20000:
                raise ValueError('读取范围无效')
            value = {'text': text[offset:offset + limit], 'offset': offset, 'totalCharacters': len(text), 'truncated': offset > 0 or offset + limit < len(text)}
        Path(output).write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
    elif operation in ('export', 'export-checked'):
        export(Path(source), Path(output), sys.argv[4] if len(sys.argv) > 4 else None,
               sys.argv[5] if len(sys.argv) > 5 else None, verify=operation == 'export-checked')
    else:
        raise ValueError('未知文档操作')
