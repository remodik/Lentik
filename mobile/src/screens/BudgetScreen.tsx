import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  RefreshControl,
  Alert,
  Switch,
} from "react-native";
import { isAxiosError } from "axios";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { ActionButton, EditModal, ScreenHeader } from "../components/FamilyScreenControls";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  listTransactions,
  createTransaction,
  getMonthSummary,
  deleteTransaction,
  getCategories,
  getBalances,
} from "../api/budget";
import { getFamily } from "../api/families";
import { apiErrorMessage } from "../api/errors";
import { useFamily } from "../context/FamilyContext";
import { useAuth } from "../context/AuthContext";
import { themedStyles, colors, fontSize, spacing, radius, buttonH, touchMin, readAppearance, watchAppearance } from "../theme";
import type {
  BudgetCategories,
  BudgetMemberBalance,
  BudgetSummary,
  BudgetTransaction,
  BudgetTransactionCreateInput,
  BudgetType,
  FamilyMember,
  Money,
} from "../api/types";

type IconName = keyof typeof Ionicons.glyphMap;
type FilterKey = "all" | "income" | "expense";
type ShareInput = { user_id: string; share: string };

const MONTH_NAMES = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
];

const CATEGORY_LABELS: Record<string, string> = {
  salary: "Зарплата",
  pension: "Пенсия",
  gift: "Подарок",
  other_income: "Другой доход",
  groceries: "Продукты",
  utilities: "Коммуналка",
  transport: "Транспорт",
  health: "Здоровье",
  entertainment: "Развлечения",
  education: "Образование",
  clothing: "Одежда",
  household: "Хозяйство",
  other_expense: "Прочее",
};

const CATEGORY_ICONS: Record<string, IconName> = {
  salary: "wallet-outline",
  pension: "cash-outline",
  gift: "gift-outline",
  other_income: "trending-up-outline",
  groceries: "cart-outline",
  utilities: "flash-outline",
  transport: "bus-outline",
  health: "medkit-outline",
  entertainment: "film-outline",
  education: "book-outline",
  clothing: "shirt-outline",
  household: "home-outline",
  other_expense: "pricetag-outline",
};

const labelFor = (cat: string): string => CATEGORY_LABELS[cat] || cat;
const iconFor = (cat: string, type: BudgetType): IconName =>
  CATEGORY_ICONS[cat] || (type === "income" ? "trending-up-outline" : "pricetag-outline");

// Как в BudgetTransactionCreate, не больше 12 цифр до запятой и двух после.
// Даже максимум в копейках (10^14 − 1) помещается в безопасное целое Number.
function parseMoney(value: string) {
  const clean = value.trim();
  if (!/^(?:\d{1,12}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,3})(?:[.,]\d{1,2})?$/.test(clean)) return NaN;
  return Number(clean.replace(/\s/g, "").replace(",", "."));
}

const formatAmount = (val: Money): string => {
  const n = typeof val === "string" ? parseFloat(val) : Number(val);
  if (!Number.isFinite(n)) return "0,00";
  return n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const formatSummary = (value: number): string => {
  const sign = value >= 0.005 ? "+" : value <= -0.005 ? "−" : "";
  return `${sign}${formatAmount(Math.abs(value))} ₽`;
};

const todayIso = (): string => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const formatDate = (iso: string): string => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
};

const shiftDate = (iso: string, days: number): string => {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
};

// Делит сумму поровну между N участниками с компенсацией остатка в копейках на первом
const splitEqually = (amount: number, userIds: string[]): ShareInput[] => {
  const n = userIds.length;
  if (n === 0) return [];
  const totalCents = Math.round(amount * 100);
  const baseCents = Math.floor(totalCents / n);
  const remainder = totalCents - baseCents * n;
  return userIds.map((uid, idx) => ({
    user_id: uid,
    share: ((baseCents + (idx < remainder ? 1 : 0)) / 100).toFixed(2),
  }));
};

export default function BudgetScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "Budget">) {
  const { currentFamily } = useFamily();
  const { user } = useAuth();
  const [{ year, month }, setPeriod] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  });
  const [notice, setNotice] = useState("");
  const period = year + "-" + String(month).padStart(2, "0");
  const today = todayIso();
  const defaultDate = today.startsWith(period) ? today : period + "-01";
  const [filter, setFilter] = useState<FilterKey>("all");
  const [items, setItems] = useState<BudgetTransaction[]>([]);
  const [summary, setSummary] = useState<BudgetSummary | null>(null);
  const [categories, setCategories] = useState<BudgetCategories>({ income: [], expense: [] });
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [balances, setBalances] = useState<BudgetMemberBalance[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showBalances, setShowBalances] = useState(false);

  // форма создания
  const [formType, setFormType] = useState<BudgetType>("expense");
  const [formCategory, setFormCategory] = useState("groceries");
  const [formAmount, setFormAmount] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formDate, setFormDate] = useState(defaultDate);
  const [formShared, setFormShared] = useState(false);
  const [formPaidBy, setFormPaidBy] = useState<string | null>(null);
  const [formParticipants, setFormParticipants] = useState<Record<string, boolean>>({});
  const [formCustomShares, setFormCustomShares] = useState<Record<string, string>>({});
  const [formEqual, setFormEqual] = useState(true);
  const [saving, setSaving] = useState(false);
  const submitting = React.useRef(false);
  const revision = React.useRef(0);
  const monthView = React.useRef(0);

  // API возвращает все операции выбранного месяца. Фильтры не требуют новых запросов.
  const visible = useMemo(() => filter === "all" ? items : items.filter(item => item.type === filter), [items, filter]);

  const loadAll = useCallback(async () => {
    if (!currentFamily) return;
    const request = ++revision.current;
    try {
      const [txRes, sumRes, catRes, famRes, balRes] = await Promise.all([
        listTransactions(currentFamily.family_id, { year, month }),
        getMonthSummary(currentFamily.family_id, year, month),
        getCategories(currentFamily.family_id),
        getFamily(currentFamily.family_id),
        getBalances(currentFamily.family_id),
      ]);
      if (revision.current !== request) return;
      setFailed(false);
      setItems(txRes.data);
      setSummary(sumRes.data);
      setCategories(catRes.data);
      setMembers(famRes.data.members || []);
      setBalances(balRes.data || []);
    } catch (error) {
      if (revision.current !== request) return;
      if (isAxiosError(error) && [401, 403, 404].includes(error.response?.status ?? 0)) {
        setNotice("");
        setSummary(null);
        setItems([]);
        setBalances([]);
        setMembers([]);
        setShowBalances(false);
        setShowAdd(false);
      }
      setFailed(true);
    } finally {
      if (revision.current === request) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [currentFamily, year, month]);

  useEffect(() => {
    setSummary(null);
    setLoading(true);
    void loadAll();
    return () => {
      revision.current++;
      monthView.current++;
    };
  }, [loadAll]);

  const onRefresh = useCallback(() => {
    setNotice("");
    setRefreshing(true);
    void loadAll();
  }, [loadAll]);

  const changeMonth = useCallback((step: number) => {
    const date = new Date(year, month - 1 + step, 1);
    setNotice("");
    setPeriod({ year: date.getFullYear(), month: date.getMonth() + 1 });
  }, [year, month]);

  const openAdd = useCallback((type: BudgetType) => {
    setFormType(type);
    setFormCategory(type === "income" ? "salary" : "groceries");
    setFormAmount("");
    setFormDescription("");
    setFormDate(defaultDate);
    setFormShared(false);
    setFormPaidBy(user?.id || null);
    const allOn: Record<string, boolean> = {};
    members.forEach((m) => {
      allOn[m.user_id] = true;
    });
    setFormParticipants(allOn);
    setFormCustomShares({});
    setFormEqual(true);
    setShowAdd(true);
  }, [defaultDate, members, user?.id]);

  const buildSplitsPayload = (amountNum: number): ShareInput[] | null => {
    if (!formShared) return null;
    const selectedIds = members
      .filter((m) => formParticipants[m.user_id])
      .map((m) => m.user_id);
    if (selectedIds.length === 0) return null;

    if (formEqual) {
      return splitEqually(amountNum, selectedIds);
    }
    return selectedIds.map((uid) => ({
      user_id: uid,
      share: parseMoney(formCustomShares[uid] ?? "").toFixed(2),
    }));
  };

  const handleSave = async () => {
    if (submitting.current) return;
    const amount = parseMoney(formAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert("Проверьте сумму", "Введите рубли и копейки, например 250,50.");
      return;
    }
    if (!formCategory) {
      Alert.alert("Ошибка", "Выберите категорию");
      return;
    }
    if (!currentFamily) return;

    let splits: ShareInput[] | null = null;
    if (formShared) {
      splits = buildSplitsPayload(amount);
      if (!splits || splits.length === 0) {
        Alert.alert("Ошибка", "Выберите хотя бы одного участника");
        return;
      }
      if (splits.some(split => !(Number(split.share) > 0))) {
        Alert.alert("Проверьте доли", "Каждому участнику должна приходиться хотя бы одна копейка.");
        return;
      }
      const cents = splits.reduce((acc, split) => acc + Math.round(Number(split.share) * 100), 0);
      if (cents !== Math.round(amount * 100)) {
        Alert.alert(
          "Ошибка",
          `Сумма долей (${formatAmount(cents / 100)}) должна равняться ${formatAmount(amount)}`,
        );
        return;
      }
      if (!formPaidBy) {
        Alert.alert("Ошибка", "Укажите, кто заплатил");
        return;
      }
    }

    submitting.current = true;
    setSaving(true);
    try {
      const payload: BudgetTransactionCreateInput = {
        type: formType,
        category: formCategory,
        amount: amount.toFixed(2),
        description: formDescription.trim() || null,
        occurred_on: formDate,
      };
      if (formShared) {
        payload.paid_by = formPaidBy;
        payload.splits = splits;
      }
      const view = monthView.current;
      await createTransaction(currentFamily.family_id, payload);
      if (view !== monthView.current) return;
      // Показываем результат только после ответа API, даже если список затем не обновится.
      setNotice((formType === "income" ? "Доход" : "Расход") +
        " сохранён · " + formatAmount(amount) + " ₽ · " + formatDate(formDate));
      if (filter !== "all" && filter !== formType) setFilter("all");
      setShowAdd(false);
      if (!formDate.startsWith(period)) {
        const [year, month] = formDate.split("-").map(Number);
        setPeriod({ year, month });
      } else {
        setRefreshing(true);
        await loadAll();
      }
    } catch (err) {
      Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось сохранить"));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const handleDelete = (tx: BudgetTransaction) => {
    Alert.alert(
      "Удалить?",
      `Удалить запись «${labelFor(tx.category)}» на ${formatAmount(tx.amount)} ₽?`,
      [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить",
          style: "destructive",
          onPress: async () => {
            try {
              const view = monthView.current;
              await deleteTransaction(tx.id);
              if (view === monthView.current) {
                setNotice("");
                await loadAll();
              }
            } catch (err) {
              Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось удалить"));
            }
          },
        },
      ],
    );
  };

  const formCategories = useMemo(() => {
    return formType === "income" ? categories.income : categories.expense;
  }, [formType, categories]);

  const hasNonZeroBalances = useMemo(
    () => balances.some((b) => Math.abs(Number(b.balance)) > 0.005),
    [balances],
  );

  // Сводка реагирует на смену темы и месяца, но не на ввод в редакторе.
  const appearance = React.useSyncExternalStore(watchAppearance, readAppearance);
  const header = useMemo(() => (
    <View>
      {failed && (
        <View style={styles.empty}>
          <Text accessibilityRole="alert" style={styles.emptyText}>Не удалось обновить бюджет. Показаны предыдущие данные.</Text>
          <ActionButton label="Повторить" onPress={onRefresh} disabled={refreshing} secondary />
        </View>
      )}
      <View style={styles.monthNav}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Предыдущий месяц" onPress={() => changeMonth(-1)} style={styles.monthBtn} activeOpacity={0.7}>
          <Ionicons name="chevron-back" size={28} color={colors.primary} />
        </TouchableOpacity>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text style={styles.monthName}>{MONTH_NAMES[month - 1]}</Text>
          <Text style={styles.monthYear}>{year}</Text>
        </View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Следующий месяц" onPress={() => changeMonth(1)} style={styles.monthBtn} activeOpacity={0.7}>
          <Ionicons name="chevron-forward" size={28} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {summary && (
        <View style={styles.summaryCard}>
          <View style={styles.summaryRow}>
            <View style={styles.summaryCell}>
              <Text style={styles.summaryLabel}>Доходы</Text>
              <Text style={[styles.summaryValue, { color: Number(summary.total_income) ? colors.success : colors.text }]}>
                {formatSummary(Number(summary.total_income))}
              </Text>
            </View>
            <View style={styles.summaryCell}>
              <Text style={styles.summaryLabel}>Расходы</Text>
              <Text style={[styles.summaryValue, { color: Number(summary.total_expense) ? colors.error : colors.text }]}>
                {formatSummary(-Number(summary.total_expense))}
              </Text>
            </View>
          </View>
          <View style={styles.balanceRow}>
            <Text style={styles.balanceLabel}>Остаток</Text>
            <Text
              style={[
                styles.balanceValue,
                { color: !Number(summary.balance) ? colors.text : Number(summary.balance) > 0 ? colors.success : colors.error },
              ]}
            >
              {formatSummary(Number(summary.balance))}
            </Text>
          </View>
        </View>
      )}

      {hasNonZeroBalances && (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Кто кому должен"
          style={styles.balancesBtn}
          onPress={() => setShowBalances(true)}
          activeOpacity={0.85}
        >
          <Ionicons name="people-outline" size={22} color={colors.primary} />
          <Text style={styles.balancesBtnText}>Кто кому должен</Text>
          <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
        </TouchableOpacity>
      )}

      <View style={styles.actionsRow}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Добавить доход"
          style={[styles.actionBtn, { backgroundColor: colors.success }]}
          onPress={() => openAdd("income")}
          activeOpacity={0.85}
        >
          <Ionicons name="add" size={24} color={colors.onPrimary} />
          <Text style={styles.actionText}>Доход</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Добавить расход"
          style={[styles.actionBtn, { backgroundColor: colors.error }]}
          onPress={() => openAdd("expense")}
          activeOpacity={0.85}
        >
          <Ionicons name="remove" size={24} color={colors.onPrimary} />
          <Text style={styles.actionText}>Расход</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.filterRow}>
        {(
          [
            { key: "all", label: "Все" },
            { key: "income", label: "Доходы" },
            { key: "expense", label: "Расходы" },
          ] as { key: FilterKey; label: string }[]
        ).map((f) => (
          <TouchableOpacity
            key={f.key}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === f.key }}
            style={[styles.filterChip, filter === f.key && styles.filterChipActive]}
            onPress={() => { setNotice(""); setFilter(f.key); }}
            activeOpacity={0.8}
          >
            <Text style={[styles.filterText, filter === f.key && styles.filterTextActive]}>
              {f.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  ), [appearance, failed, refreshing, onRefresh, changeMonth, month, year, summary, hasNonZeroBalances, openAdd, filter]);

  const renderTxItem = ({ item }: { item: BudgetTransaction }) => {
    const isIncome = item.type === "income";
    const hasSplits = (item.splits || []).length > 0;
    return (
      <TouchableOpacity
        style={styles.txRow}
        accessibilityHint="Удерживайте, чтобы удалить операцию"
        accessibilityActions={[{ name: "delete", label: "Удалить операцию" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "delete") handleDelete(item);
        }}
        onLongPress={() => handleDelete(item)}
        activeOpacity={0.85}
      >
        <View
          style={[
            styles.txIcon,
            { backgroundColor: isIncome ? colors.success + "22" : colors.error + "22" },
          ]}
        >
          <Ionicons
            name={iconFor(item.category, item.type)}
            size={26}
            color={isIncome ? colors.success : colors.error}
          />
        </View>
        <View style={styles.txInfo}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.xs }}>
            <Text style={styles.txCategory}>{labelFor(item.category)}</Text>
            {hasSplits && (
              <View style={styles.sharedBadge}>
                <Ionicons name="people" size={12} color={colors.primary} />
                <Text style={styles.sharedBadgeText}>общая</Text>
              </View>
            )}
          </View>
          {item.description ? (
            <Text style={styles.txDesc} numberOfLines={1}>
              {item.description}
            </Text>
          ) : null}
          <Text style={styles.txMeta}>
            {formatDate(item.occurred_on)}
            {item.paid_by_name
              ? ` · заплатил ${item.paid_by_name}`
              : item.author_name
                ? ` · ${item.author_name}`
                : ""}
          </Text>
        </View>
        <Text style={[styles.txAmount, { color: isIncome ? colors.success : colors.error }]}>
          {isIncome ? "+" : "−"}
          {formatAmount(item.amount)} ₽
        </Text>
      </TouchableOpacity>
    );
  };

  // Авто-распределение поровну для подсказки в UI кастомных долей
  const equalShareHint = useMemo<ShareInput[] | null>(() => {
    const amount = parseMoney(formAmount);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const selected = members.filter((m) => formParticipants[m.user_id]);
    if (selected.length === 0) return null;
    return splitEqually(amount, selected.map((m) => m.user_id));
  }, [formAmount, members, formParticipants]);

  const customSharesSum = useMemo(() => {
    const selected = members.filter((m) => formParticipants[m.user_id]);
    return selected.reduce((acc, m) => {
      const v = parseMoney(formCustomShares[m.user_id] ?? "");
      return acc + (Number.isFinite(v) ? v : 0);
    }, 0);
  }, [members, formParticipants, formCustomShares]);

  const formAmountNum = parseMoney(formAmount) || 0;

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="Бюджет семьи" onClose={navigation.goBack} />
      {!!notice && <Text style={styles.notice} accessibilityLiveRegion="polite">{notice}</Text>}

      {loading ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : failed && !summary ? (
        <View style={styles.empty}>
          <Text accessibilityRole="alert" style={styles.emptyTitle}>Не удалось загрузить бюджет</Text>
          <ActionButton label="Повторить" onPress={onRefresh} disabled={refreshing} />
        </View>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(i) => i.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: spacing.xl }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[colors.primary]}
            />
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="wallet-outline" size={36} color={colors.textMuted} />
              <Text style={styles.emptyTitle}>
                {filter === "all" ? "За месяц нет операций" : filter === "income" ? "За месяц нет доходов" : "За месяц нет расходов"}
              </Text>
              {filter === "all" && <Text style={styles.emptyText}>Добавьте первый доход или расход.</Text>}
            </View>
          }
          renderItem={renderTxItem}
        />
      )}

      {showAdd && (
        <EditModal title={formType === "income" ? "Новый доход" : "Новый расход"}
          onClose={() => setShowAdd(false)} busy={saving}
          dirty={!!formAmount || !!formDescription || formShared || formDate !== defaultDate}>
          <View pointerEvents={saving ? "none" : "auto"}>
            <View style={styles.typeRow}>
              <TouchableOpacity
                accessibilityRole="radio" accessibilityState={{ checked: formType === "income" }}
                style={[
                  styles.typeChip,
                  formType === "income" && {
                    backgroundColor: colors.success,
                    borderColor: colors.success,
                  },
                ]}
                onPress={() => {
                  setFormType("income");
                  setFormCategory("salary");
                }}
                activeOpacity={0.85}
              >
                <Text style={[styles.typeText, formType === "income" && { color: colors.onPrimary }]}>
                  Доход
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="radio" accessibilityState={{ checked: formType === "expense" }}
                style={[
                  styles.typeChip,
                  formType === "expense" && {
                    backgroundColor: colors.error,
                    borderColor: colors.error,
                  },
                ]}
                onPress={() => {
                  setFormType("expense");
                  setFormCategory("groceries");
                }}
                activeOpacity={0.85}
              >
                <Text style={[styles.typeText, formType === "expense" && { color: colors.onPrimary }]}>
                  Расход
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.fieldLabel}>Сумма, ₽</Text>
            <TextInput
              style={styles.input}
              accessibilityLabel="Сумма в рублях"
              editable={!saving}
              value={formAmount}
              onChangeText={setFormAmount}
              placeholder="0,00"
              placeholderTextColor={colors.textMuted}
              keyboardType="decimal-pad"
            />

            <Text style={styles.fieldLabel}>Дата</Text>
            <View style={styles.dateRow}>
              <TouchableOpacity
                style={styles.dateBtn}
                accessibilityRole="button" accessibilityLabel="Предыдущий день" onPress={() => setFormDate(shiftDate(formDate, -1))}
                activeOpacity={0.7}
              >
                <Ionicons name="chevron-back" size={24} color={colors.primary} />
              </TouchableOpacity>
              <Text style={styles.dateText}>{formatDate(formDate)}</Text>
              <TouchableOpacity
                style={styles.dateBtn}
                accessibilityRole="button" accessibilityLabel="Следующий день" onPress={() => setFormDate(shiftDate(formDate, 1))}
                activeOpacity={0.7}
              >
                <Ionicons name="chevron-forward" size={24} color={colors.primary} />
              </TouchableOpacity>
            </View>
            <TouchableOpacity accessibilityRole="button" style={styles.dateBtn} onPress={() => setFormDate(todayIso())}>
              <Text style={styles.todayLink}>Сегодня</Text>
            </TouchableOpacity>

            <Text style={styles.fieldLabel}>Категория</Text>
            <View style={styles.catGrid}>
              {formCategories.map((cat) => (
                <TouchableOpacity
                  key={cat}
                  accessibilityLabel={labelFor(cat)}
                  accessibilityRole="radio" accessibilityState={{ checked: formCategory === cat }}
                  style={[styles.catChip, formCategory === cat && styles.catChipActive]}
                  onPress={() => setFormCategory(cat)}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name={iconFor(cat, formType)}
                    size={20}
                    color={formCategory === cat ? colors.onPrimary : colors.primary}
                  />
                  <Text style={[styles.catText, formCategory === cat && { color: colors.onPrimary }]}>
                    {labelFor(cat)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.fieldLabel}>Комментарий (необязательно)</Text>
            <TextInput
              style={styles.input}
              accessibilityLabel="Комментарий"
              editable={!saving}
              value={formDescription}
              onChangeText={setFormDescription}
              placeholder="Например: молоко и хлеб"
              placeholderTextColor={colors.textMuted}
              maxLength={300}
            />

            {members.length >= 2 && (
              <View style={styles.sharedSection}>
                <View style={styles.sharedToggle}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sharedTitle}>Разделить между участниками</Text>
                    <Text style={styles.sharedHint}>Учтётся в балансах семьи</Text>
                  </View>
                  <Switch
                    accessibilityLabel="Разделить между участниками"
                    value={formShared}
                    onValueChange={setFormShared}
                    trackColor={{ false: colors.border, true: colors.primaryLight }}
                    thumbColor={formShared ? colors.primary : colors.textMuted}
                  />
                </View>

                {formShared && (
                  <View style={{ marginTop: spacing.md }}>
                    <Text style={styles.fieldLabel}>Кто заплатил</Text>
                    <View style={styles.payerRow}>
                      {members.map((m) => (
                        <TouchableOpacity
                          key={m.user_id}
                          accessibilityRole="radio" accessibilityState={{ checked: formPaidBy === m.user_id }}
                          style={[
                            styles.payerChip,
                            formPaidBy === m.user_id && styles.payerChipActive,
                          ]}
                          onPress={() => setFormPaidBy(m.user_id)}
                          activeOpacity={0.8}
                        >
                          <Text
                            style={[
                              styles.payerText,
                              formPaidBy === m.user_id && { color: colors.onPrimary },
                            ]}
                          >
                            {m.display_name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    <Text style={styles.fieldLabel}>Участники</Text>
                    {members.map((m) => {
                      const on = !!formParticipants[m.user_id];
                      const hint = equalShareHint?.find((s) => s.user_id === m.user_id);
                      return (
                        <View key={m.user_id} style={styles.participantRow}>
                          <Switch
                            accessibilityLabel={`Участвует в расходе, ${m.display_name}`}
                            value={on}
                            onValueChange={(v) =>
                              setFormParticipants((p) => ({ ...p, [m.user_id]: v }))
                            }
                            trackColor={{ false: colors.border, true: colors.primaryLight }}
                            thumbColor={on ? colors.primary : colors.textMuted}
                          />
                          <Text
                            style={[styles.participantName, !on && { color: colors.textMuted }]}
                          >
                            {m.display_name}
                          </Text>
                          {on && !formEqual ? (
                            <TextInput
                              style={styles.shareInput}
                              accessibilityLabel={`Доля в рублях, ${m.display_name}`}
                              editable={!saving}
                              value={formCustomShares[m.user_id] || ""}
                              onChangeText={(v) =>
                                setFormCustomShares((p) => ({ ...p, [m.user_id]: v }))
                              }
                              placeholder={hint ? hint.share : "0,00"}
                              placeholderTextColor={colors.textMuted}
                              keyboardType="decimal-pad"
                            />
                          ) : on && hint ? (
                            <Text style={styles.equalShare}>{formatAmount(hint.share)} ₽</Text>
                          ) : null}
                        </View>
                      );
                    })}

                    <View style={styles.equalSplitRow}>
                      <Text style={[styles.fieldLabel, { marginTop: 0, marginBottom: 0 }]}>
                        Поровну
                      </Text>
                      <Switch
                        accessibilityLabel="Разделить поровну"
                        value={formEqual}
                        onValueChange={setFormEqual}
                        trackColor={{ false: colors.border, true: colors.primaryLight }}
                        thumbColor={formEqual ? colors.primary : colors.textMuted}
                      />
                    </View>

                    {!formEqual && formAmountNum > 0 && (
                      <Text
                        style={[
                          styles.sharesSumHint,
                          {
                            color:
                              Math.abs(customSharesSum - formAmountNum) < 0.005
                                ? colors.success
                                : colors.error,
                          },
                        ]}
                      >
                        Сумма долей: {formatAmount(customSharesSum)} ₽ {" / "}
                        {formatAmount(formAmountNum)} ₽
                      </Text>
                    )}
                  </View>
                )}
              </View>
            )}
          </View>
          <ActionButton label={saving ? "Сохраняем…" : "Сохранить"} disabled={saving} onPress={handleSave} />
        </EditModal>
      )}

      {showBalances && (
        <EditModal title="Балансы участников" onClose={() => setShowBalances(false)}>
          <Text style={styles.balancesHint}>
            Учитываются только общие траты с разделением.{"\n"}
            «+» — участнику должны вернуть, «−» — должен другим.
          </Text>
          {balances.map((b) => {
            const v = Number(b.balance);
            const color =
              Math.abs(v) < 0.005
                ? colors.textSecondary
                : v >= 0
                  ? colors.success
                  : colors.error;
            return (
              <View key={b.user_id} style={styles.balanceItemRow}>
                <View style={styles.balanceAvatar}>
                  <Text style={styles.balanceAvatarText}>
                    {b.display_name.charAt(0).toUpperCase()}
                  </Text>
                </View>
                <Text style={styles.balanceName}>{b.display_name}</Text>
                <Text style={[styles.balanceAmount, { color }]}>
                  {formatSummary(v)}
                </Text>
              </View>
            );
          })}
          <ActionButton secondary label="Закрыть" onPress={() => setShowBalances(false)} />
        </EditModal>
      )}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  monthNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  notice: { textAlign: "center", color: colors.success, fontSize: fontSize.sm, padding: spacing.sm },
  monthBtn: { minWidth: touchMin, minHeight: touchMin, alignItems: "center", justifyContent: "center" },
  monthName: { textAlign: "center", flexShrink: 1, fontSize: fontSize.lg, fontWeight: "700", color: colors.text },
  monthYear: { fontSize: fontSize.sm, color: colors.textSecondary, marginTop: 2 },

  summaryCard: {
    marginHorizontal: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  summaryRow: { gap: spacing.sm },
  summaryCell: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  summaryLabel: { fontSize: fontSize.base, color: colors.textSecondary },
  summaryValue: { fontSize: fontSize.lg, fontWeight: "700" },
  balanceRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  balanceLabel: { fontSize: fontSize.base, fontWeight: "600", color: colors.textSecondary },
  balanceValue: { fontSize: fontSize.xl, fontWeight: "800" },

  balancesBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    minHeight: buttonH,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.primary + "55",
  },
  balancesBtnText: { flex: 1, fontSize: fontSize.base, fontWeight: "700", color: colors.text },

  actionsRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    marginTop: spacing.md,
  },
  actionBtn: {
    flexGrow: 1,
    paddingHorizontal: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    minHeight: buttonH,
    borderRadius: radius.md,
  },
  actionText: { fontSize: fontSize.base, fontWeight: "700", color: colors.onPrimary },

  filterRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  filterChip: {
    flexGrow: 1,
    paddingHorizontal: spacing.sm,
    minHeight: touchMin,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    backgroundColor: colors.surfaceWarm,
  },
  filterChipActive: { backgroundColor: colors.primary },
  filterText: { fontSize: fontSize.sm, fontWeight: "600", color: colors.textSecondary },
  filterTextActive: { color: colors.onPrimary },

  txRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  txIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  txInfo: { flexGrow: 1, flexBasis: 140 },
  txCategory: { fontSize: fontSize.base, fontWeight: "700", color: colors.text },
  txDesc: { fontSize: fontSize.sm, color: colors.textSecondary, marginTop: 2 },
  txMeta: { fontSize: fontSize.xs, color: colors.textMuted, marginTop: 2 },
  txAmount: { marginLeft: "auto", fontSize: fontSize.base, fontWeight: "700" },
  sharedBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: colors.primary + "15",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  sharedBadgeText: { fontSize: fontSize.xs, color: colors.primary, fontWeight: "600" },

  empty: { alignItems: "center", padding: spacing.md, gap: spacing.sm },
  emptyTitle: { textAlign: "center", fontSize: fontSize.lg, fontWeight: "700", color: colors.text },
  emptyText: {
    fontSize: fontSize.base,
    color: colors.textSecondary,
    marginTop: spacing.sm,
    textAlign: "center",
  },

  typeRow: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.lg },
  typeChip: {
    flex: 1,
    minHeight: touchMin,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.surfaceWarm,
  },
  typeText: { textAlign: "center", flexShrink: 1, fontSize: fontSize.base, fontWeight: "700", color: colors.text },

  fieldLabel: {
    fontSize: fontSize.sm,
    fontWeight: "700",
    color: colors.textSecondary,
    marginBottom: spacing.xs,
    marginTop: spacing.sm,
  },
  input: {
    minHeight: buttonH,
    backgroundColor: colors.inputBg,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: fontSize.base,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },

  catGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  catChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceWarm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  catChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  catText: { textAlign: "center", flexShrink: 1, fontSize: fontSize.sm, fontWeight: "600", color: colors.text },

  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.inputBg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    minHeight: buttonH,
    paddingHorizontal: spacing.sm,
  },
  dateBtn: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  dateText: { textAlign: "center", flexShrink: 1, fontSize: fontSize.base, fontWeight: "700", color: colors.text },
  todayLink: {
    fontSize: fontSize.sm,
    color: colors.primary,
    fontWeight: "600",
    marginTop: spacing.xs,
    alignSelf: "flex-end",
  },

  sharedSection: {
    marginTop: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  sharedToggle: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  sharedTitle: { fontSize: fontSize.base, fontWeight: "700", color: colors.text },
  sharedHint: { fontSize: fontSize.xs, color: colors.textSecondary, marginTop: 2 },

  payerRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  payerChip: {
    paddingHorizontal: spacing.md,
    minHeight: 48,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceWarm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  payerChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  payerText: { fontSize: fontSize.sm, fontWeight: "600", color: colors.text },

  participantRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  participantName: { flexGrow: 1, flexBasis: 110, fontSize: fontSize.base, fontWeight: "600", color: colors.text },
  shareInput: {
    width: 110,
    minHeight: 48,
    backgroundColor: colors.inputBg,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    fontSize: fontSize.base,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    textAlign: "right",
  },
  equalShare: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    fontWeight: "600",
    minWidth: 90,
    textAlign: "right",
  },
  equalSplitRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.sm,
  },
  sharesSumHint: { fontSize: fontSize.sm, fontWeight: "600", marginTop: spacing.xs, textAlign: "right" },

  balancesHint: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    marginBottom: spacing.md,
    lineHeight: 22,
  },
  balanceItemRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  balanceAvatar: {
    width: 42,
    minHeight: 48,
    borderRadius: 21,
    backgroundColor: colors.surfaceWarm,
    alignItems: "center",
    justifyContent: "center",
  },
  balanceAvatarText: { fontSize: fontSize.base, fontWeight: "700", color: colors.primary },
  balanceName: { flexGrow: 1, flexBasis: 110, fontSize: fontSize.base, fontWeight: "600", color: colors.text },
  balanceAmount: { fontSize: fontSize.lg, fontWeight: "800" },
}));
