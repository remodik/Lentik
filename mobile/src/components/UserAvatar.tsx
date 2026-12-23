import React, { useState } from "react";
import { Image, Text, View } from "react-native";
import { useAuth } from "../context/AuthContext";
import { attachmentUrl } from "../api/attachments";
import { colors } from "../theme";

export default function UserAvatar({ name, url, size = 38 }: {
  name: string; url?: string | null; size?: number;
}) {
  const { token } = useAuth();
  const [failed, setFailed] = useState<string>();
  const uri = url && attachmentUrl(url);
  const shape = { width: size, height: size, borderRadius: size / 2 };
  if (uri && token && uri !== failed) {
    return <Image accessible={false} style={shape} source={{ uri, headers: { Authorization: "Bearer " + token } }}
      onError={() => setFailed(uri)} />;
  }
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return <View style={[shape, { alignItems: "center", justifyContent: "center", backgroundColor: colors.primaryDark }]}
    importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    <Text allowFontScaling={false} style={{ color: colors.onPrimary, fontSize: Math.floor(size * .4), fontWeight: "700" }}>
      {initials || "?"}
    </Text>
  </View>;
}
