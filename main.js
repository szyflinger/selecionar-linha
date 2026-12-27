const { Menu, Plugin, PluginSettingTab, Setting } = require("obsidian");

const DEFAULTS = { paragrafo: true, nota: true };
const ICONE = "box-select";
const OPCOES = [
  { id: "paragrafo", title: "Parágrafo ou bloco", icon: "pilcrow" },
  { id: "nota", title: "Nota inteira", icon: "file-text" },
];

const VAZIA = /^[\s>]*$/;
const TITULO = /^\s{0,3}#{1,6}(\s|$)/;
const SEPARADOR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const CERCA = /^[\s>]*(`{3,}|~{3,})(.*)$/;

// Última linha das propriedades (frontmatter), ou -1 se não houver.
function fimDasPropriedades(editor) {
  if (editor.getLine(0).trimEnd() !== "---") return -1;
  for (let i = 1; i < editor.lineCount(); i++) {
    if (editor.getLine(i).trimEnd() === "---") return i;
  }
  return -1;
}

// Bloco de código que contém a linha, com as cercas; null se não houver.
function blocoDeCodigo(editor, line, inicio) {
  let aberta = null;
  for (let i = inicio; i < editor.lineCount(); i++) {
    const m = CERCA.exec(editor.getLine(i));
    if (m && !aberta) {
      if (i > line) return null;
      if (m[1][0] === "`" && m[2].includes("`")) continue;
      aberta = { i, marca: m[1] };
    } else if (m && m[1][0] === aberta.marca[0] && m[1].length >= aberta.marca.length && !m[2].trim()) {
      if (i >= line) return [aberta.i, i];
      aberta = null;
    } else if (!aberta && i >= line) {
      return null;
    }
  }
  return aberta ? [aberta.i, editor.lastLine()] : null;
}

function limitesDoBloco(editor, line) {
  const props = fimDasPropriedades(editor);
  if (line <= props) return [0, props];
  const codigo = blocoDeCodigo(editor, line, props + 1);
  if (codigo) return codigo;

  const isolada = (i) => {
    const t = editor.getLine(i);
    return VAZIA.test(t) || TITULO.test(t) || SEPARADOR.test(t) || CERCA.test(t);
  };
  if (isolada(line)) return [line, line];
  let de = line;
  let ate = line;
  while (de > props + 1 && !isolada(de - 1)) de--;
  while (ate < editor.lastLine() && !isolada(ate + 1)) ate++;
  return [de, ate];
}

function selecionarLinhas(editor, de, ate) {
  editor.setSelection({ line: de, ch: 0 }, { line: ate, ch: editor.getLine(ate).length });
}

module.exports = class SelecionarLinha extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.addSettingTab(new Ajustes(this.app, this));

    // Antes de registrar o comando: é o registro que faz a barra ser remontada.
    this.prepararBarra();

    this.addCommand({
      id: "linha",
      name: "Linha",
      icon: ICONE,
      editorCallback: (editor) => {
        const { line } = editor.getCursor();
        selecionarLinhas(editor, line, line);
      },
    });
    this.addCommand({
      id: "paragrafo",
      name: "Parágrafo ou bloco",
      icon: "pilcrow",
      editorCallback: (editor) => {
        selecionarLinhas(editor, ...limitesDoBloco(editor, editor.getCursor().line));
      },
    });
    this.addCommand({
      id: "nota",
      name: "Nota inteira",
      icon: "file-text",
      editorCallback: (editor) => {
        const fim = editor.lastLine();
        let de = fimDasPropriedades(editor) + 1;
        while (de > 0 && de < fim && !editor.getLine(de).trim()) de++;
        selecionarLinhas(editor, Math.min(de, fim), fim);
      },
    });

    // Barra desenhada em HTML: o Obsidian transforma o toque longo em "contextmenu".
    let segurou = null;
    this.registerDomEvent(document, "contextmenu", (evt) => {
      const el = evt.target instanceof Element ? evt.target.closest(".mobile-toolbar-option") : null;
      if (!el || el.getAttribute("aria-label") !== this.nomeDoComando()) return;
      evt.preventDefault();
      segurou = el;
      this.abrirMenu(this.botoes.get(el), { x: evt.clientX, y: evt.clientY });
    });
    // Soltar o dedo depois do toque longo não pode contar como toque simples.
    this.registerDomEvent(document, "pointerdown", () => (segurou = null), true);
    this.registerDomEvent(
      document,
      "click",
      (evt) => {
        if (!segurou?.contains(evt.target)) return;
        segurou = null;
        evt.preventDefault();
        evt.stopPropagation();
      },
      true
    );
  }

  nomeDoComando() {
    return this.app.commands.findCommand(`${this.manifest.id}:linha`)?.name;
  }

  // Barra nativa do iPhone: o botão precisa declarar que tem menu ao segurar, como o
  // de link do próprio Obsidian. É API interna; se mudar, o toque simples continua.
  prepararBarra() {
    this.botoes = new WeakMap();
    const barra = this.app.mobileToolbar;
    const original = barra?.commandButton;
    if (typeof original !== "function") return;

    const plugin = this;
    let ativo = true;
    const novo = function (id, ...resto) {
      const criado = original.call(this, id, ...resto);
      try {
        const botao = criado?.[0];
        if (ativo && botao && id === `${plugin.manifest.id}:linha`) {
          plugin.botoes.set(botao.el, botao);
          botao.setMenu({ on: "hold", show: (pos) => plugin.abrirMenu(botao, pos) });
        }
      } catch (e) {
        console.error("Selecionar linha: menu do botão indisponível", e);
      }
      return criado;
    };
    barra.commandButton = novo;
    this.register(() => {
      ativo = false;
      if (barra.commandButton === novo) delete barra.commandButton;
    });
  }

  abrirMenu(botao, pos) {
    const itens = OPCOES.filter((o) => this.settings[o.id]).map((o) => ({
      title: o.title,
      icon: o.icon,
      onClick: () => this.app.commands.executeCommandById(`${this.manifest.id}:${o.id}`),
    }));
    if (!itens.length) return;

    const barra = this.app.mobileToolbar;
    if (botao && typeof barra?.showToolbarMenu === "function") {
      barra.showToolbarMenu(botao, itens, pos);
      return;
    }
    const menu = new Menu();
    for (const o of itens) {
      menu.addItem((i) => i.setTitle(o.title).setIcon(o.icon).onClick(o.onClick));
    }
    menu.showAtPosition(pos);
  }
};

class Ajustes extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    this.addToggle("paragrafo", "Parágrafo ou bloco", "Mostrar no menu ao segurar o botão.");
    this.addToggle("nota", "Nota inteira", "Mostrar no menu ao segurar o botão.");
  }

  addToggle(key, name, desc) {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(desc)
      .addToggle((t) =>
        t.setValue(this.plugin.settings[key]).onChange(async (v) => {
          this.plugin.settings[key] = v;
          await this.plugin.saveData(this.plugin.settings);
        })
      );
  }
}
