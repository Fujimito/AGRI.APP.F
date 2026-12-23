// app.js は window.React / window.ReactDOM / window.Astryx だけを見る
import * as React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Theme } from "@astryxdesign/core/theme";
import { Token } from "@astryxdesign/core/Token";
import ja from "agri:ja"; // build.mjs が、使う部品の分だけを渡す
import { agriTheme } from "./out/agri.js"; // astryx theme build の出力

window.React = React;
window.ReactDOM = { createRoot, flushSync };
window.Astryx = {
  Theme, agriTheme, InternationalizationProvider, ja,
  Button, IconButton, Icon, Card, SegmentedControl, SegmentedControlItem, TextInput,
  Banner, ProgressBar, Badge, Token, AlertDialog, BottomSheet
};
