import React, { useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { theme } from '@/constants/theme';
import { useApp } from '@/contexts/AppContext';
import { formatPrice } from '@/services/mockData';
import { CONDITIONS } from '@/constants/config';

export default function ExploreScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { getFilteredProducts, user } = useApp();

  const products = useMemo(() => getFilteredProducts(), [getFilteredProducts]);

  const cityCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    products.forEach((p) => {
      counts[p.city] = (counts[p.city] || 0) + 1;
    });
    return counts;
  }, [products]);

  const getConditionColor = (id: string) => {
    return CONDITIONS.find((c) => c.id === id)?.color || theme.textSecondary;
  };

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>استكشاف المنطقة</Text>
        <Text style={styles.subtitle}>{user.state} — {Object.keys(cityCounts).length} مدن نشطة</Text>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Stats */}
        <View style={styles.statsContainer}>
          <View style={styles.statCard}>
            <MaterialIcons name="phone-android" size={28} color={theme.primary} />
            <Text style={styles.statValue}>{products.length}</Text>
            <Text style={styles.statLabel}>إعلان نشط</Text>
          </View>
          <View style={styles.statCard}>
            <MaterialIcons name="store" size={28} color={theme.secondary} />
            <Text style={styles.statValue}>{new Set(products.map((p) => p.sellerId)).size}</Text>
            <Text style={styles.statLabel}>بائع نشط</Text>
          </View>
          <View style={styles.statCard}>
            <MaterialIcons name="location-city" size={28} color={theme.accent} />
            <Text style={styles.statValue}>{Object.keys(cityCounts).length}</Text>
            <Text style={styles.statLabel}>مدينة</Text>
          </View>
        </View>

        {/* City sections */}
        {Object.entries(cityCounts).map(([city, count]) => (
          <View key={city} style={styles.citySection}>
            <View style={styles.cityHeader}>
              <View style={styles.cityInfo}>
                <MaterialIcons name="location-city" size={22} color={theme.primary} />
                <Text style={styles.cityName}>{city}</Text>
              </View>
              <View style={styles.cityCount}>
                <Text style={styles.cityCountText}>{count} إعلان</Text>
              </View>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
            >
              {products
                .filter((p) => p.city === city)
                .slice(0, 5)
                .map((product) => (
                  <Pressable
                    key={product.id}
                    style={styles.miniCard}
                    onPress={() => router.push(`/product/${product.id}`)}
                  >
                    <Image
                      source={{ uri: product.images[0] }}
                      style={styles.miniImage}
                      contentFit="cover"
                    />
                    <View style={styles.miniContent}>
                      <Text style={styles.miniModel} numberOfLines={1}>
                        {product.brand} {product.model}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                        <View style={[styles.miniConditionDot, { backgroundColor: getConditionColor(product.condition) }]} />
                        <Text style={styles.miniSpec}>{product.ram} • {product.storage}</Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
                        <Text style={styles.miniPrice}>{formatPrice(product.price)}</Text>
                        {product.sellerType === 'verified_merchant' ? (
                          <MaterialIcons name="verified" size={14} color={theme.verified} />
                        ) : null}
                      </View>
                    </View>
                  </Pressable>
                ))}
            </ScrollView>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.background },
  header: { backgroundColor: '#FFF', paddingHorizontal: 16, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: theme.border },
  title: { fontSize: 24, fontWeight: '800', color: theme.textPrimary, textAlign: 'left', writingDirection: 'rtl' },
  subtitle: { fontSize: 14, color: theme.textSecondary, marginTop: 4, textAlign: 'left', writingDirection: 'rtl' },
  statsContainer: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, marginTop: 16, marginBottom: 8 },
  statCard: { flex: 1, backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, padding: 16, alignItems: 'center', ...theme.shadows.card },
  statValue: { fontSize: 24, fontWeight: '700', color: theme.textPrimary, marginTop: 8 },
  statLabel: { fontSize: 11, color: theme.textSecondary, fontWeight: '500', marginTop: 2 },
  citySection: { marginBottom: 20 },
  cityHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, marginBottom: 12, marginTop: 8 },
  cityInfo: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cityName: { fontSize: 16, fontWeight: '600', color: theme.textPrimary, writingDirection: 'rtl' },
  cityCount: { backgroundColor: `${theme.primary}10`, paddingHorizontal: 10, paddingVertical: 4, borderRadius: theme.borderRadius.full },
  cityCountText: { fontSize: 12, fontWeight: '600', color: theme.primary },
  miniCard: { width: 160, backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, overflow: 'hidden', ...theme.shadows.card },
  miniImage: { width: 160, height: 120, backgroundColor: theme.backgroundSecondary },
  miniContent: { padding: 10 },
  miniModel: { fontSize: 13, fontWeight: '600', color: theme.textPrimary, writingDirection: 'rtl', textAlign: 'left' },
  miniConditionDot: { width: 6, height: 6, borderRadius: 3 },
  miniSpec: { fontSize: 11, color: theme.textSecondary },
  miniPrice: { fontSize: 14, fontWeight: '700', color: theme.primary, textAlign: 'left', writingDirection: 'rtl' },
});
