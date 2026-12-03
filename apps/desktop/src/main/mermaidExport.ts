/**
 * 导出时的 Mermaid 渲染：把 HTML 里的 ```mermaid 代码块换成真正的图。
 *
 * 为什么放在主进程用隐藏窗口做：marked 在主进程把 Markdown 转成 HTML，主进程本身
 * 没有 DOM / canvas，跑不了 mermaid。这里复用了导出 PDF 已有的「隐藏 BrowserWindow」
 * 思路——把 mermaid 的 UMD 包和一段渲染脚本内联进临时 HTML，加载后在页面里渲染，
 * 再把渲染完的 body 取回来替换原 HTML。
 *
 * 两种输出：
 * - `svg`：矢量，用于 HTML 与 PDF（PDF 走 printToPDF，矢量不失真）；
 * - `png`：位图（2 倍图），用于 Word。Word 对 HTML 里的内联 SVG 支持很差，
 *   经常显示空白，所以这里用 canvas 栅格化；栅格化必须避开 foreignObject，
 *   因此 PNG 模式下关闭 htmlLabels，让标签走 SVG 文本。
 *
 * 渲染失败不中断导出：图块位置显示一行错误说明，其余内容照常导出。
 */
import { BrowserWindow } from 'electron';
import { writeFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** 输出形态：矢量给 HTML/PDF，位图给 Word */
export type MermaidOutput = 'svg' | 'png';

/** mermaid UMD 包源码缓存（3MB 左右，读一次即可） */
let bundleCache: string | null = null;
function getMermaidBundle(): string {
  if (bundleCache !== null) return bundleCache;
  try {
    bundleCache = readFileSync(require.resolve('mermaid/dist/mermaid.min.js'), 'utf-8');
  } catch {
    bundleCache = '';
  }
  return bundleCache;
}

/** 文档里是否存在待渲染的 mermaid 代码块（marked 输出的是 `<pre><code class="language-mermaid">`） */
export function hasMermaidBlock(html: string): boolean {
  return /<code[^>]*class="[^"]*language-mermaid/.test(html);
}

/**
 * 页面里执行的渲染脚本。
 *
 * 要点：
 * - 逐块 `mermaid.render()`，拿到 SVG 字符串后整体替换掉 `<pre>`；
 * - 完成后把注入的脚本节点与 mermaid 留下的临时节点一并清掉，body 才能直接取用；
 * - 结果写进 `window.__mermaidState`，主进程轮询它判断是否渲染结束。
 */
function buildRunnerScript(mode: MermaidOutput): string {
  const options =
    mode === 'png'
      ? `{ startOnLoad: false, theme: 'default', securityLevel: 'strict', htmlLabels: false, flowchart: { htmlLabels: false } }`
      : `{ startOnLoad: false, theme: 'default', securityLevel: 'strict' }`;
  return `
window.__mermaidState = { done: false, count: 0, failed: 0 };
(async () => {
  const state = window.__mermaidState;
  try {
    const codes = [...document.querySelectorAll('pre > code.language-mermaid')];
    if (codes.length === 0) { state.done = true; return; }
    mermaid.initialize(${options});

    // SVG → PNG：Word 对内联 SVG 支持差，这里用 canvas 栅格化成 2 倍图
    const rasterize = async (svgText) => {
      const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
      const svgEl = doc.documentElement;
      let w = 0, h = 0;
      const viewBox = svgEl.getAttribute('viewBox');
      if (viewBox) {
        const parts = viewBox.split(/[\\s,]+/).map(Number);
        w = parts[2]; h = parts[3];
      }
      if (!w || !h) {
        w = parseFloat(svgEl.getAttribute('width')) || 800;
        h = parseFloat(svgEl.getAttribute('height')) || 600;
      }
      const scale = 2;
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      // 白底：Word 里图块下面经常是页面底色，透明会显得脏
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    };

    let index = 0;
    for (const code of codes) {
      const source = code.textContent || '';
      const holder = document.createElement('div');
      holder.className = 'mermaid-figure';
      const pre = code.closest('pre');
      try {
        const svgId = 'mermaid-export-' + index++;
        const result = await mermaid.render(svgId, source);
        holder.innerHTML = ${mode === 'png' ? `'<img alt="Mermaid 图表" src="' + (await rasterize(result.svg)) + '" />'` : `result.svg`};
        if (pre) pre.replaceWith(holder); else code.replaceWith(holder);
      } catch (error) {
        holder.className = 'mermaid-figure mermaid-figure-error';
        holder.textContent = 'Mermaid 图表渲染失败：' + (error && error.message ? error.message : String(error));
        if (pre) pre.replaceWith(holder); else code.replaceWith(holder);
        state.failed += 1;
      }
    }
    state.count = codes.length;
  } catch (error) {
    state.error = error && error.message ? error.message : String(error);
  } finally {
    // 临时节点清理：mermaid 渲染时会在 body 下插入 d<id> 容器
    document.querySelectorAll('body > div[id^="dmermaid-export-"]').forEach((el) => el.remove());
    document.getElementById('__mermaid_bundle')?.remove();
    document.getElementById('__mermaid_runner')?.remove();
    state.done = true;
  }
})();
`;
}

/** 轮询等待页面里的渲染脚本结束 */
async function waitForRender(win: BrowserWindow, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const done = await win.webContents.executeJavaScript(
      'Boolean(window.__mermaidState && window.__mermaidState.done)'
    );
    if (done) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Mermaid 渲染超时');
}

/**
 * 把已生成的导出 HTML 里的 mermaid 代码块渲染成图，返回新的 HTML。
 * 没有 mermaid 代码块时原样返回，不额外开窗口。
 */
export async function renderMermaidInHtml(html: string, mode: MermaidOutput): Promise<string> {
  if (!hasMermaidBlock(html)) return html;
  const bundle = getMermaidBundle();
  if (!bundle) return html; // 打包缺资源时退化成源码块，不影响导出其它内容

  const inlined = html.replace(
    '</body>',
    // 必须用函数式替换：mermaid 包里存在 `$&`、`$'` 这类字符，
    // 用字符串做替换会被 String.replace 当成替换模式，把整段 HTML 搅碎
    () =>
      `<script id="__mermaid_bundle">${bundle}</script>\n<script id="__mermaid_runner">${buildRunnerScript(mode)}</script>\n</body>`
  );

  const tempHtml = join(
    tmpdir(),
    `markdownnote-mermaid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`
  );
  await writeFile(tempHtml, inlined, 'utf-8');

  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true }
  });
  try {
    await win.loadFile(tempHtml);
    await waitForRender(win, 20000);
    const body = (await win.webContents.executeJavaScript('document.body.innerHTML')) as string;
    // 用渲染后的 body 换掉原来的 body，其它结构（head / 样式）保持不动。
    // 这里同样用函数式替换，理由同上：渲染结果里带 `$` 序列的概率不低。
    return html.replace(/(<body[^>]*>)[\s\S]*(<\/body>)/, () => `<body>${body}</body>`);
  } finally {
    win.destroy();
    await rm(tempHtml, { force: true }).catch(() => undefined);
  }
}
