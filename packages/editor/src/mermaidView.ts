/**
 * Mermaid 图表节点视图：把 ```mermaid 代码块在所见即所得里渲染成图。
 *
 * 背景：`@milkdown/plugin-diagram` 只提供了 diagram 节点（atom）以及它与
 * ```mermaid 代码块之间的互相转换，**既没有 NodeView，也从不调用 mermaid.render**
 * —— 于是文档里写好的图表在编辑器里只是一段纯文本源码，看不到图。
 * 这里补上渲染与编辑：
 * - 打开文档即渲染成 SVG；
 * - 主题（浅色 / 深色）变化时自动重绘，图里文字颜色跟着走；
 * - 语法错误只在图块内显示错误信息，不影响文档其它内容；
 * - 点击图块进入编辑态，直接改 Mermaid 源码，失焦 / ⌘+Enter 提交，Esc 放弃。
 *
 * 数据落点：源码存在节点的 `value` 属性里（插件的 toMarkdown 会把它写回
 * ```mermaid 代码块），提交时只改这个属性，不动节点本身的文本内容。
 */
import mermaid from 'mermaid';
import { $prose } from '@milkdown/kit/utils';
import { Plugin } from '@milkdown/kit/prose/state';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import type { EditorView, NodeView } from '@milkdown/kit/prose/view';

/** 渲染用的自增 id：mermaid 要求每次渲染有唯一 id，否则会复用上一次的临时节点 */
let renderSeq = 0;

/** 读取节点里保存的 Mermaid 源码 */
function readSource(node: ProseNode): string {
  return String(node.attrs['value'] ?? '');
}

/** 把 CSS 颜色（#rgb / #rrggbb / rgb(a)）解析成 RGB 分量，解析不了返回 null */
function parseColor(raw: string): [number, number, number] | null {
  const value = raw.trim();
  if (!value) return null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const body = hex[1] ?? '';
    const full = body.length === 3 ? body.replace(/./g, (c) => c + c) : body;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16)
    ];
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(value);
  if (rgb) {
    const parts = (rgb[1] ?? '').split(',').map((p) => parseFloat(p));
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
    }
  }
  return null;
}

/**
 * 当前是否深色主题。
 *
 * 主题色是渲染层以 CSS 变量（`--bg-app`）注入在应用根节点上的，自定义属性会继承，
 * 因此从图块自身读得到；用背景亮度判断，避免依赖具体是哪个主题 id。
 */
function isDarkTheme(el: HTMLElement): boolean {
  const color = parseColor(getComputedStyle(el).getPropertyValue('--bg-app'));
  if (!color) return false;
  const [r, g, b] = color;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
}

/** 按明暗主题初始化 mermaid（字体跟随正文，不写死成 mermaid 默认字体） */
function applyTheme(dark: boolean): void {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'default',
    fontFamily: 'inherit'
  });
}

class MermaidNodeView implements NodeView {
  /** 节点根元素（保留 data-type="diagram"） */
  dom: HTMLElement;
  private node: ProseNode;
  private canvas: HTMLElement;
  private input: HTMLTextAreaElement | null = null;
  private editing = false;
  /** 渲染序号：异步渲染返回时用它判断结果是否已过期 */
  private seq = 0;
  /** 上次渲染用的源码，避免重复渲染 */
  private renderedCode: string | null = null;
  /** 上次渲染时的主题，用于主题切换后重绘 */
  private renderedDark: boolean | null = null;
  private destroyed = false;
  /** 主题变化监听：应用根节点的 style 变了就比一次背景亮度 */
  private themeObserver: MutationObserver | null = null;
  private themeTimer = 0;

  constructor(
    node: ProseNode,
    private view: EditorView,
    private getPos: () => number | undefined
  ) {
    this.node = node;

    this.dom = document.createElement('div');
    this.dom.className = 'md-mermaid';
    this.dom.dataset['type'] = 'diagram';
    this.dom.contentEditable = 'false';

    this.canvas = document.createElement('div');
    this.canvas.className = 'md-mermaid-canvas';
    this.dom.append(this.canvas);

    this.dom.addEventListener('click', (event) => {
      if (this.editing) return;
      // 点图块即进入编辑态；阻止冒泡，别让编辑器把点击当成普通选区操作
      event.preventDefault();
      this.enterEdit();
    });

    this.watchTheme();
    void this.render();
  }

  /** 主题切换时重绘：观察应用根节点的 style / class 变化，去抖后比一次背景亮度 */
  private watchTheme(): void {
    if (typeof MutationObserver === 'undefined') return;
    this.themeObserver = new MutationObserver(() => {
      window.clearTimeout(this.themeTimer);
      this.themeTimer = window.setTimeout(() => {
        if (this.destroyed || this.editing) return;
        if (isDarkTheme(this.dom) === this.renderedDark) return;
        void this.render();
      }, 120);
    });
    this.themeObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['style', 'class'],
      subtree: true
    });
  }

  /** 渲染（或重绘）图表 */
  private async render(): Promise<void> {
    const code = readSource(this.node);
    const dark = isDarkTheme(this.dom);
    this.renderedCode = code;
    this.renderedDark = dark;

    if (!code.trim()) {
      this.canvas.className = 'md-mermaid-canvas md-mermaid-empty';
      this.canvas.textContent = '空图表：点击这里填写 Mermaid 源码';
      return;
    }

    const token = ++this.seq;
    applyTheme(dark);
    const svgId = `mermaid-svg-${(renderSeq += 1)}`;
    try {
      const { svg } = await mermaid.render(svgId, code);
      if (this.destroyed || token !== this.seq) return;
      this.canvas.className = 'md-mermaid-canvas';
      this.canvas.innerHTML = svg;
    } catch (error) {
      if (this.destroyed || token !== this.seq) return;
      this.canvas.className = 'md-mermaid-canvas md-mermaid-error';
      const message = error instanceof Error ? error.message : String(error);
      const title = document.createElement('div');
      title.className = 'md-mermaid-error-title';
      title.textContent = 'Mermaid 图表语法错误';
      const detail = document.createElement('pre');
      detail.className = 'md-mermaid-error-detail';
      detail.textContent = message;
      this.canvas.replaceChildren(title, detail);
    } finally {
      // mermaid 渲染会往 body 里插一个 `d<id>` 临时节点，异常路径下会残留，顺手清掉
      document.getElementById(`d${svgId}`)?.remove();
    }
  }

  /** 进入编辑态：把画布换成文本框，光标置于末尾 */
  private enterEdit(): void {
    if (this.editing) return;
    this.editing = true;
    this.dom.classList.add('md-mermaid-editing');

    const input = document.createElement('textarea');
    input.className = 'md-mermaid-input';
    input.spellcheck = false;
    input.value = readSource(this.node);
    input.rows = Math.min(12, Math.max(4, input.value.split('\n').length));
    this.input = input;

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.exitEdit(false);
        return;
      }
      // ⌘/Ctrl + Enter 提交（输入法组合态下让输入法先吃掉按键）
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
        event.preventDefault();
        this.exitEdit(true);
      }
    });
    input.addEventListener('blur', () => {
      // 失焦即提交，避免改动丢失
      if (this.editing) this.exitEdit(true);
    });

    this.canvas.replaceWith(input);
    window.setTimeout(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }, 0);
  }

  /** 退出编辑态：commit 为 true 时写回源码并重绘 */
  private exitEdit(commit: boolean): void {
    if (!this.editing) return;
    const input = this.input;
    this.editing = false;
    this.input = null;
    this.dom.classList.remove('md-mermaid-editing');
    // 先把画布放回去，后续事务触发的 update() 才有地方画
    input?.replaceWith(this.canvas);

    if (!commit || !input) {
      void this.render();
      return;
    }
    const pos = this.getPos();
    if (pos === undefined) return;
    const code = input.value;
    // 没改就不派发事务，避免无意义的脏标记
    if (code === readSource(this.node)) return;
    this.view.dispatch(
      this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, value: code })
    );
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    // 编辑态下外部改动（撤销等）不打断输入，退出编辑后统一重绘
    if (this.editing) return true;
    const code = readSource(node);
    if (code !== this.renderedCode || isDarkTheme(this.dom) !== this.renderedDark) {
      this.renderedCode = code;
      void this.render();
    }
    return true;
  }

  /** 图块内的点击 / 编辑事件自己处理，不交给 ProseMirror */
  stopEvent(event: Event): boolean {
    if (this.editing) return true;
    return event.type === 'click' || event.type === 'mousedown';
  }

  /** 画布是 mermaid 生成的 DOM，告诉 ProseMirror 不必关心这些变更 */
  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.destroyed = true;
    this.seq += 1;
    window.clearTimeout(this.themeTimer);
    this.themeObserver?.disconnect();
    this.themeObserver = null;
  }
}

/** 给 diagram 节点挂上渲染视图 */
export const mermaidViewPlugin = $prose(
  () =>
    new Plugin({
      props: {
        nodeViews: {
          diagram: (node, view, getPos) => new MermaidNodeView(node, view, getPos)
        }
      }
    })
);
