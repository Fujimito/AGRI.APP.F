// アプリの配色と寸法。今の緑を引き継ぎ、押す部分を大きくする。明るい配色だけを使う
import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral";

export const colorModes = ["light"];
const one = c => [c, c]; // 明暗どちらも同じ色
const family = { family: "Hiragino Sans", fallbacks: "'Noto Sans JP', system-ui, sans-serif" };

export const agriTheme = defineTheme({
  name: "agri",
  extends: neutralTheme,
  typography: { scale: { base: 16, ratio: 1.15 }, body: family, heading: family },
  tokens: {
    "--size-element-sm": "44px",
    "--size-element-md": "48px",
    "--size-element-lg": "56px",
    "--color-accent": one("#24693F"),
    "--color-on-accent": one("#FFFFFF"),
    "--color-text-accent": one("#24693F"),
    "--color-text-primary": one("#1C2B21"),
    "--color-text-secondary": one("#4A5A50"),
    "--color-background-body": one("#F0F3EC"),
    "--color-border-control": one("#7D8C80")
  }
});
