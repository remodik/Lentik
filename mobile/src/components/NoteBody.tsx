import React, { type ReactNode } from "react";
import { Alert, Linking, Platform, StyleSheet, Text } from "react-native";
import { themedStyles, colors, fontSize } from "../theme";

function confirmLink(url: string) {
  Alert.alert("Открыть ссылку?", url, [
    { text: "Отмена", style: "cancel" },
    { text: "Открыть", onPress: () => {
      void Linking.openURL(url).catch(() => Alert.alert("Не удалось открыть ссылку", url));
    } },
  ]);
}

// Поддерживаем те же простые выделения, что и в вебе. Ссылки открываем
// только после подтверждения адреса, остальной текст не интерпретируем как HTML.
function inline(line: string): ReactNode {
  const tokens = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_|\[([^\[\]]+)\]\(([^)\s]+)\)/g;
  const parts: ReactNode[] = [];
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(line)) !== null) {
    const [raw, code, bold, italic, emphasis, label, url] = match;
    const key = match.index;
    if (key > start) parts.push(line.slice(start, key));
    if (url) {
      parts.push(/^(?:https?:\/\/|mailto:)/i.test(url)
        ? <Text key={key} style={styles.link} accessibilityRole="link" onPress={() => confirmLink(url)}>{label}</Text>
        : label);
    } else {
      const style = code ? styles.code : bold ? styles.bold : styles.italic;
      parts.push(<Text key={key} style={style}>{code ?? bold ?? italic ?? emphasis}</Text>);
    }
    start = key + raw.length;
  }
  if (!start) return line;
  if (start < line.length) parts.push(line.slice(start));
  return parts;
}

export default function NoteBody({ content }: { content: string }) {
  const body: ReactNode[] = [];
  let fenced = false;
  for (const line of content.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (body.length) body.push("\n");
    const key = body.length;
    if (fenced) {
      body.push(<Text key={key} style={styles.code}>{line}</Text>);
    } else if (/^\s{0,3}#{1,3}\s+/.test(line)) {
      body.push(<Text key={key} accessibilityRole="header" style={styles.heading}>
        {inline(line.replace(/^\s{0,3}#{1,3}\s+/, ""))}
      </Text>);
    } else if (/^\s*>/.test(line)) {
      body.push(<Text key={key} style={styles.quote}>│ {inline(line.replace(/^\s*>\s?/, ""))}</Text>);
    } else if (/^\s*([-*_])\1\1+\s*$/.test(line)) {
      body.push("———");
    } else {
      const text = inline(line.replace(/^\s*[-+*]\s+/, "• "));
      body.push(typeof text === "string" ? text : <React.Fragment key={key}>{text}</React.Fragment>);
    }
  }
  return <Text selectable style={styles.content}>{body}</Text>;
}

const styles = themedStyles(() => StyleSheet.create({
  content: { color: colors.text, fontSize: fontSize.lg, lineHeight: 30 },
  heading: { fontWeight: "700", fontSize: fontSize.xl },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  quote: { color: colors.textSecondary, fontStyle: "italic" },
  code: { fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", backgroundColor: colors.surfaceWarm },
  link: { textDecorationLine: "underline", color: colors.primaryDark },
}));
