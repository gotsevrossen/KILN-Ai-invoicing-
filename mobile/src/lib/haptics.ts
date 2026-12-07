import * as Haptics from 'expo-haptics';

export function playInteractionHaptic() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
}
