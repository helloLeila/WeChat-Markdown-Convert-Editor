const numberToken = (theme, key, fallback) => {
  const value = Number(theme?.[key]);
  return Number.isFinite(value) ? value : fallback;
};

const colorToken = (theme, key, fallback) => theme?.[key] || fallback;

function replaceOpeningTag(source, tag, attributes) {
  const pattern = new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'gi');
  return source.replace(pattern, `<${tag} style="${attributes}">`);
}

function addStyleToTag(source, tag, attributes) {
  const pattern = new RegExp(`<${tag}\\b([^>]*)>`, 'gi');
  return source.replace(pattern, (full, existingAttributes) => {
    // Server-rendered HTML may already carry the previous theme.
    existingAttributes = existingAttributes.replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/i, '');
    return `<${tag} style="${attributes}"${existingAttributes}>`;
  });
}

export function inlineWechatHtml(source = '', theme = {}) {
  const bodySize = numberToken(theme, 'bodySize', 16);
  const lineHeight = numberToken(theme, 'lineHeight', 1.8);
  const paragraph = numberToken(theme, 'paragraph', 16);
  const section = numberToken(theme, 'section', 30);
  const h1Size = numberToken(theme, 'h1Size', 25);
  const h2Size = numberToken(theme, 'h2Size', 20);
  const h3Size = numberToken(theme, 'h3Size', 17);
  const captionSize = numberToken(theme, 'captionSize', 13);
  const imageRadius = numberToken(theme, 'imageRadius', 4);
  const primary = colorToken(theme, 'primary', '#176b5b');
  const primaryDark = colorToken(theme, 'primaryDark', '#10483d');
  const text = colorToken(theme, 'text', '#252a2e');
  const heading = colorToken(theme, 'heading', '#1f2c28');
  const muted = colorToken(theme, 'muted', '#6b7280');
  const border = colorToken(theme, 'border', '#e5e7eb');
  const quoteBg = colorToken(theme, 'quoteBg', '#eef6f1');
  const quoteText = colorToken(theme, 'quoteText', '#52615a');
  const quoteBorder = colorToken(theme, 'quoteBorder', '#79a691');
  const codeBg = colorToken(theme, 'codeBg', '#f1f6f3');
  const codeText = colorToken(theme, 'codeText', '#29463a');
  const tableHead = colorToken(theme, 'tableHead', '#eef6f1');

  const editorial = theme.id === 'editorial-green';
  const technical = theme.id === 'tech-blue';
  const serif = "font-family:'Songti SC','STSong','SimSun',serif";
  const title = editorial ? `text-align:center;letter-spacing:.06em;${serif}` : 'text-align:left';
  const body = editorial ? `letter-spacing:.04em;${serif}` : 'letter-spacing:normal';
  const width = numberToken(theme, 'heading2BorderWidth', 4);
  let chapter = `padding-left:${width ? 11 : 0}px;border-left:${width}px solid ${primary};color:${heading};text-align:left`;
  let quote = `padding:13px 15px;border-left:3px solid ${quoteBorder};border-radius:0 4px 4px 0;background:${quoteBg};font-size:14px;line-height:1.75`;
  let divider = `margin:26px 0;border-top:1px solid ${border}`;
  if (editorial) {
    chapter = `padding:0;border:0;color:${primaryDark};${title}`;
    quote = `padding:16px 12px;border:0;border-radius:0;border-top:1px solid ${quoteBorder};border-bottom:1px solid ${quoteBorder};background:transparent;font-size:16px;line-height:1.9;${serif}`;
    divider = `width:48px;margin:36px auto;border-top:2px solid ${primary}`;
  } else if (technical) {
    chapter = `padding:8px 12px;border-left:${width}px solid ${primary};background:${tableHead};color:${primaryDark};text-align:left`;
    quote = `padding:12px 14px;border:1px solid ${quoteBorder};border-radius:6px;background:${quoteBg};font-size:15px;line-height:1.65`;
    divider = `margin:22px 0;border-top:1px dashed ${quoteBorder}`;
  }

  let html = String(source);
  html = replaceOpeningTag(html, 'h1', `margin:0 0 ${paragraph + 4}px;color:${heading};font-size:${h1Size}px;line-height:1.28;font-weight:700;${title}`);
  html = replaceOpeningTag(html, 'h2', `margin:${section}px 0 13px;font-size:${h2Size}px;line-height:1.35;font-weight:700;${chapter}`);
  const subheadingColor = technical ? primary : heading;
  const smallHeadingSize = Math.min(bodySize, h3Size);
  const subheadings = [
    ['h3', 23, 9, h3Size, 700],
    ['h4', 20, 8, smallHeadingSize, 700],
    ['h5', 18, 7, smallHeadingSize, 600],
    ['h6', 16, 6, Math.max(12, smallHeadingSize - 1), 600],
  ];
  for (const [tag, top, bottom, size, weight] of subheadings) {
    html = replaceOpeningTag(html, tag, `margin:${top}px 0 ${bottom}px;color:${subheadingColor};font-size:${size}px;line-height:1.5;font-weight:${weight};text-align:left;${body}`);
  }
  html = replaceOpeningTag(html, 'p', `margin:0 0 ${paragraph}px;color:${text};font-size:${bodySize}px;line-height:${lineHeight};text-align:left;${body}`);
  html = addStyleToTag(html, 'strong', `color:${primary};font-weight:750`);
  html = addStyleToTag(html, 'em', 'font-style:italic');
  html = addStyleToTag(html, 'u', 'text-decoration:underline');
  html = addStyleToTag(html, 'del', 'text-decoration:line-through');
  html = addStyleToTag(html, 'a', `color:${primaryDark};text-decoration:none`);
  html = replaceOpeningTag(html, 'blockquote', `margin:20px 0;color:${quoteText};text-align:left;${quote}`);
  html = replaceOpeningTag(html, 'figure', 'margin:21px 0 23px;text-align:center');
  html = replaceOpeningTag(html, 'figcaption', `margin-top:7px;color:${muted};font-size:${captionSize}px;line-height:1.5;text-align:center`);
  html = addStyleToTag(html, 'img', `display:block;max-width:100%;height:auto;margin:0 auto;border-radius:${imageRadius}px`);
  html = replaceOpeningTag(html, 'ul', `margin:0 0 ${paragraph}px;padding-left:1.4em;color:${text};font-size:${bodySize}px;line-height:${lineHeight};text-align:left`);
  html = replaceOpeningTag(html, 'ol', `margin:0 0 ${paragraph}px;padding-left:1.4em;color:${text};font-size:${bodySize}px;line-height:${lineHeight};text-align:left`);
  html = replaceOpeningTag(html, 'li', 'margin:0 0 6px;padding-left:2px;text-align:left');
  html = replaceOpeningTag(html, 'pre', `margin:18px 0;padding:14px;overflow-x:auto;border:1px solid ${border};border-radius:4px;background:${codeBg};color:${codeText};font:12px/1.7 SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;text-align:left`);
  html = addStyleToTag(html, 'code', `font-family:SFMono-Regular,Menlo,monospace;color:${codeText};background:${codeBg};font-size:.92em`);
  html = html.replace(/<div\s+class=(['"])table-wrap\1>/gi, `<div style="margin:0 0 ${paragraph}px;overflow-x:auto">`);
  html = replaceOpeningTag(html, 'table', `width:100%;border-collapse:collapse;border-spacing:0;color:${text};font-size:14px;line-height:1.6;text-align:left`);
  html = replaceOpeningTag(html, 'th', `padding:8px 10px;border:1px solid ${border};background:${tableHead};color:${primaryDark};font-weight:700;text-align:left`);
  html = replaceOpeningTag(html, 'td', `padding:8px 10px;border:1px solid ${border};color:${text};vertical-align:top;text-align:left`);
  html = replaceOpeningTag(html, 'hr', `height:0;border:0;${divider}`);
  return html;
}
