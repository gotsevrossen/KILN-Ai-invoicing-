import Feather from '@expo/vector-icons/Feather';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';

import type { Stage } from '@/data/selectors';
import { useLang, useScreenFonts } from '@/i18n';
import { usePalette } from '@/theme/use-palette';

const STEPS: Stage[] = ['estimate', 'work', 'invoice', 'paid'];

/**
 * Estimate · Work · Invoice · Paid, with done steps checked and the current step in orange.
 * A step with an action in `onStep` can be tapped (open that step's page, or go back to it).
 */
export function Stepper({ stage, onStep = {} }: { stage: Stage; onStep?: Partial<Record<Stage, () => void>> }) {
  const p = usePalette();
  const f = useScreenFonts();
  const { t } = useLang();
  const narrow = useWindowDimensions().width < 350;
  const current = STEPS.indexOf(stage);
  // a paid job has every step done
  const doneUpTo = stage === 'paid' ? STEPS.length : current;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      {STEPS.map((step, i) => {
        const done = i < doneUpTo;
        const now = i === current && stage !== 'paid';
        const bg = done ? p.inverse : now ? p.accent : 'transparent';
        const fg = done ? p.onInverse : now ? p.onAccent : p.muted;
        const action = onStep[step];
        return (
          <Pressable
            key={step}
            onPress={action}
            disabled={!action}
            accessibilityRole={action ? 'button' : 'text'}
            accessibilityState={{ selected: now, disabled: !action }}
            accessibilityLabel={t('flow.stepOf', { n: i + 1, name: t(`flow.${step}`) })}
            style={({ pressed }) => ({ flex: 1, alignItems: 'center', gap: 4, minHeight: 52, opacity: pressed ? 0.6 : 1 })}>
            <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%' }}>
              <View style={{ flex: 1, height: 2, backgroundColor: i === 0 ? 'transparent' : i <= doneUpTo ? p.inverse : p.line }} />
              <View
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: bg,
                  borderWidth: done || now ? 0 : 2,
                  borderColor: p.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                {done ? (
                  <Feather name="check" size={17} color={fg} />
                ) : (
                  <Text style={{ includeFontPadding: false, fontFamily: f.bold, fontSize: 14, color: fg }}>{i + 1}</Text>
                )}
              </View>
              <View style={{ flex: 1, height: 2, backgroundColor: i === STEPS.length - 1 ? 'transparent' : i < doneUpTo ? p.inverse : p.line }} />
            </View>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={{ fontFamily: now ? f.bold : f.medium, fontSize: narrow ? 11 : 13, color: done || now ? p.ink : p.muted }}>
              {t(`flow.${step}`)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
