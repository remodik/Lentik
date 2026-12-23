import React, { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { Choice, ScreenHeader, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import FamilyResourceStatus from "../components/FamilyResourceStatus";
import UserAvatar from "../components/UserAvatar";
import { useFamily } from "../context/FamilyContext";
import { useFamilyResource } from "../hooks/useFamilyResource";
import { themedStyles, colors, radius, spacing } from "../theme";

type Achievement = {
  id: string; name: string; icon: string; description: string;
  current: number; target: number; unlocked_at: string | null;
};

type Achievements = {
  catalog: Achievement[];
  leaderboard: {
    user_id: string; display_name: string; avatar_url: string | null;
    badges: { achievement_id: string; unlocked_at: string }[];
  }[];
};

function Progress({ current, target }: { current: number; target: number }) {
  const count = Math.min(current, target);
  return (
    <View accessible accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, now: count, max: target }} style={ui.field}>
      <Text style={ui.text}>{count} из {target}</Text>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${100 * count / (target || 1)}%` }]} />
      </View>
    </View>
  );
}

function AchievementsList({ familyId }: { familyId: string }) {
  const [family, setFamily] = useState(false);
  const state = useFamilyResource<Achievements>(`/families/${familyId}/achievements`);
  const { data } = state;
  const catalog = new Map(data?.catalog.map(item => [item.id, item]));
  return (
    <ScrollView contentContainerStyle={ui.list}
      refreshControl={<RefreshControl refreshing={!!data && state.loading} onRefresh={state.reload} />}>
      <View style={ui.choices}>
        <Choice label="Мои" selected={!family} onPress={() => setFamily(false)} />
        <Choice label="Семья" selected={family} onPress={() => setFamily(true)} />
      </View>
      <FamilyResourceStatus {...state} />
      {data && !family && (
        <>
          <View style={ui.row}>
            <Text style={ui.title}>Получено наград</Text>
            <Progress current={data.catalog.filter(item => item.unlocked_at).length} target={data.catalog.length} />
          </View>
          {data.catalog.map(item => (
            <View key={item.id} style={[ui.row, styles.card]}>
              <Text style={ui.title}>{item.icon} {item.name}</Text>
              <Text style={ui.text}>{item.description}</Text>
              {item.unlocked_at ? (
                <Text style={styles.unlocked}>Получено {new Date(item.unlocked_at).toLocaleDateString("ru-RU")}</Text>
              ) : <Progress current={item.current} target={item.target} />}
            </View>
          ))}
        </>
      )}
      {data && family && data.leaderboard.map(member => (
        <View key={member.user_id} style={[ui.row, styles.card]}>
          <View style={styles.person}>
            <UserAvatar name={member.display_name} url={member.avatar_url} size={48} />
            <View style={styles.name}>
              <Text style={ui.title}>{member.display_name}</Text>
              <Text style={ui.text}>Награды · {member.badges.length} из {data.catalog.length}</Text>
            </View>
          </View>
          {member.badges.map(badge => {
            const item = catalog.get(badge.achievement_id);
            return item && (
              <Text key={item.id} style={ui.text}>
                {item.icon} {item.name} · {new Date(badge.unlocked_at).toLocaleDateString("ru-RU")}
              </Text>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

export default function AchievementsScreen() {
  const navigation = useNavigation();
  const { currentFamily } = useFamily();
  const familyId = currentFamily?.family_id;
  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Достижения" onClose={navigation.goBack} />
      {familyId && <AchievementsList key={familyId} familyId={familyId} />}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  track: { height: 10, borderRadius: radius.full, backgroundColor: colors.border, overflow: "hidden" },
  fill: { height: "100%", backgroundColor: colors.success },
  card: { gap: spacing.sm },
  unlocked: { ...ui.label, color: colors.success },
  person: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  name: { flex: 1 },
}));
