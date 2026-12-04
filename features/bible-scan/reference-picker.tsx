import { Feather } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { kjvBooks } from "@/features/bible-canon";
import { displayBibleBookName, type BibleBookLanguage } from "@/features/bible-book-names";
import { useAppTranslation } from "@/ui/app-language";
import { colors, radius, typography } from "@/ui/theme";

type Stage = "books" | "chapters";

export function BibleScanReferencePicker({
  bookLanguage,
  initialBook,
  initialChapter,
  onClose,
  onSelect,
}: {
  bookLanguage: BibleBookLanguage;
  initialBook: string;
  initialChapter: number;
  onClose: () => void;
  onSelect: (book: string, chapter: number) => void;
}) {
  const { t } = useAppTranslation();
  const insets = useSafeAreaInsets();
  const [stage, setStage] = useState<Stage>("books");
  const [query, setQuery] = useState("");
  const [book, setBook] = useState(initialBook);
  const [chapter, setChapter] = useState(initialChapter);

  const localized = (name: string) => displayBibleBookName(name, bookLanguage);
  const books = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return kjvBooks;
    return kjvBooks.filter(
      (item) =>
        localized(item.name).toLocaleLowerCase().includes(needle) ||
        item.name.toLocaleLowerCase().includes(needle),
    );
  }, [bookLanguage, query]);
  const selected = kjvBooks.find((item) => item.name === book);

  return (
    <View style={{ backgroundColor: colors.cream, flex: 1, paddingTop: insets.top }}>
      <View style={{ alignItems: "center", flexDirection: "row", gap: 12, paddingHorizontal: 18, paddingVertical: 14 }}>
        <Pressable
          accessibilityLabel={stage === "books" ? t("common.close") : t("common.back")}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            if (stage === "chapters") setStage("books");
            else onClose();
          }}
          style={{ alignItems: "center", height: 44, justifyContent: "center", width: 44 }}
        >
          <Feather color={colors.ink} name={stage === "books" ? "x" : "chevron-left"} size={22} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[typography.heading, { color: colors.ink, fontSize: 20 }]}>
            {stage === "books" ? t("bible.scan.pickBook") : localized(book)}
          </Text>
          <Text style={[typography.caption, { color: colors.muted }]}>
            {stage === "books" ? t("bible.scan.pickBookHint") : t("bible.scan.pickChapter")}
          </Text>
        </View>
        <View style={{ width: 44 }} />
      </View>

      {stage === "books" ? (
        <>
          <View style={{ paddingHorizontal: 18, paddingBottom: 12 }}>
            <View style={{ position: "relative" }}>
              <TextInput
                accessibilityLabel={t("bible.scan.searchBooks")}
                autoCapitalize="none"
                onChangeText={setQuery}
                placeholder={t("bible.scan.searchBooks")}
                placeholderTextColor={colors.muted}
                style={{
                  backgroundColor: colors.paper,
                  borderColor: colors.line,
                  borderRadius: radius.lg,
                  borderWidth: 1,
                  color: colors.ink,
                  fontSize: 16,
                  minHeight: 48,
                  paddingHorizontal: 44,
                }}
                value={query}
              />
              <Feather color={colors.muted} name="search" size={18} style={{ left: 14, position: "absolute", top: 15 }} />
            </View>
          </View>
          <FlatList
            data={books}
            keyboardShouldPersistTaps="handled"
            keyExtractor={(item) => item.name}
            contentContainerStyle={{ paddingBottom: insets.bottom + 20, paddingHorizontal: 18 }}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setBook(item.name);
                  setChapter(item.chapters[0] ?? 1);
                  setStage("chapters");
                }}
                style={({ pressed }) => ({
                  alignItems: "center",
                  borderBottomColor: colors.line,
                  borderBottomWidth: 1,
                  flexDirection: "row",
                  justifyContent: "space-between",
                  minHeight: 50,
                  opacity: pressed ? 0.6 : 1,
                  paddingVertical: 12,
                })}
              >
                <Text style={[typography.body, { color: colors.ink, flex: 1 }]}>{localized(item.name)}</Text>
                <Text style={[typography.caption, { color: colors.muted }]}>{item.chapters.length}</Text>
                <Feather color={colors.muted} name="chevron-right" size={18} style={{ marginLeft: 8 }} />
              </Pressable>
            )}
          />
        </>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24, paddingHorizontal: 18 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 8 }}>
            {(selected?.chapters ?? []).map((value) => {
              const active = value === chapter;
              return (
                <Pressable
                  accessibilityLabel={`${t("bible.scan.pickChapter")} ${value}`}
                  accessibilityRole="button"
                  onPress={() => {
                    setChapter(value);
                    onSelect(book, value);
                  }}
                  style={({ pressed }) => ({
                    alignItems: "center",
                    backgroundColor: active ? colors.olive : colors.paper,
                    borderColor: active ? colors.olive : colors.line,
                    borderRadius: radius.md,
                    borderWidth: 1,
                    height: 54,
                    justifyContent: "center",
                    opacity: pressed ? 0.65 : 1,
                    width: 54,
                  })}
                >
                  <Text style={[typography.label, { color: active ? colors.white : colors.ink }]}>{value}</Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      )}
    </View>
  );
}
