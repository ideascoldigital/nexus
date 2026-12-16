"use client";

// The Files surface's editor: CodeMirror, its language picked from the file's
// name (loaded on demand), in the app's light or dark. ⌘S / Ctrl-S saves.

import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror, { EditorView, type Extension } from "@uiw/react-codemirror";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { vscodeDark, vscodeLight } from "@uiw/codemirror-theme-vscode";

import { useResolvedTheme } from "@/hooks/use-resolved-theme";

const base = EditorView.theme({
  "&": { height: "100%", fontSize: "12.5px" },
  ".cm-scroller": {
    fontFamily:
      "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
    lineHeight: "1.55",
  },
  ".cm-gutters": { borderRight: "none" },
});

export function CodeEditor({
  value,
  filename,
  readOnly,
  onChange,
  onSave,
  goto,
}: {
  value: string;
  filename: string;
  readOnly?: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  /** Put the cursor on this line (1-based) and bring it into view; `at` makes a repeat count. */
  goto?: { line: number; at: number } | null;
}) {
  const theme = useResolvedTheme();
  // The language support loaded for a name; a stale one (another file) is not used.
  const [loaded, setLoaded] = useState<{
    name: string;
    support: Extension;
  } | null>(null);
  const language = loaded?.name === filename ? loaded.support : null;
  useEffect(() => {
    let alive = true;
    void LanguageDescription.matchFilename(languages, filename)
      ?.load()
      .then((support) => alive && setLoaded({ name: filename, support }));
    return () => {
      alive = false;
    };
  }, [filename]);

  const extensions = useMemo(
    () => [base, EditorView.lineWrapping, ...(language ? [language] : [])],
    [language],
  );

  // A jump asked for before the editor existed lands once it does.
  const view = useRef<EditorView | null>(null);
  const jump = (v: EditorView, to: { line: number }) => {
    const line = v.state.doc.line(
      Math.min(Math.max(1, to.line), v.state.doc.lines),
    );
    v.dispatch({
      selection: { anchor: line.from, head: line.to },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    v.focus();
  };
  useEffect(() => {
    if (goto && view.current) jump(view.current, goto);
  }, [goto]);

  return (
    <div
      className="h-full"
      onKeyDownCapture={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          onSave();
        }
      }}
    >
      <CodeMirror
        onCreateEditor={(v) => {
          view.current = v;
          if (goto) jump(v, goto);
        }}
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        editable={!readOnly}
        theme={theme === "dark" ? vscodeDark : vscodeLight}
        extensions={extensions}
        height="100%"
        className="h-full"
        basicSetup={{
          highlightActiveLine: !readOnly,
          foldGutter: true,
          searchKeymap: true,
        }}
      />
    </div>
  );
}
