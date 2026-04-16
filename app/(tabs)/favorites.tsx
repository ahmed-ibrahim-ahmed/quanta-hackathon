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
import { formatPrice, getTimeAgo } from '@/services/mockData';

export default function FavoritesScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { getFavoriteProducts, toggleFavorite } = useApp();

  const favoriteProducts = useMemo(() => getFavoriteProducts(), [getFavoriteProducts]);

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>المفضلة</Text>
        <Text style={styles.subtitle}>{favoriteProducts.length} إعلان محفوظ</Text>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: insets.bottom + 16 }}
        showsVerticalScrollIndicator={false}
      >
        {favoriteProducts.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIcon}>
              <MaterialIcons name="favorite-border" size={60} color={theme.textMuted} />
            </View>
            <Text style={styles.emptyTitle}>لا توجد إعلانات محفوظة</Text>
            <Text style={styles.emptySubtitle}>
              اضغط على أيقونة القلب في أي إعلان لحفظه هنا والرجوع إليه لاحقاً
            </Text>
          </View>
        ) : (
          favoriteProducts.map((product) => (
            <Pressable
              key={product.id}
              style={styles.favCard}
              onPress={() => router.push(`/product/${product.id}`)}
            >
              <Image
                source={{ uri: product.images[0] }}
                style={styles.favImage}
                contentFit="cover"
              />
              <View style={styles.favInfo}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Text style={styles.favBrand}>{product.brand}</Text>
                  {product.sellerType === 'verified_merchant' ? (
                    <MaterialIcons name="verified" size={14} color={theme.verified} />
                  ) : null}
                </View>
                <Text style={styles.favModel} numberOfLines={1}>
                  {product.model}
                </Text>
                <Text style={styles.favSpecs}>
                  {product.ram} • {product.storage} • {product.condition === 'new' ? 'جديد' : 'مستعمل'}
                </Text>
                <Text style={styles.favPrice}>{formatPrice(product.price)}</Text>
                <View style={styles.favMeta}>
                  <MaterialIcons name="location-on" size={12} color={theme.textMuted} />
                  <Text style={styles.favLocation}>{product.city}</Text>
                  <Text style={styles.favTime}>{getTimeAgo(product.createdAt)}</Text>
                </View>
              </View>
              <Pressable
                style={styles.removeBtn}
                onPress={(e) => {
                  e.stopPropagation();
                  toggleFavorite(product.id);
                }}
              >
                <MaterialIcons name="favorite" size={22} color={theme.danger} />
              </Pressable>
            </Pressable>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.background },
  header: { backgroundColor: '#FFF', paddingHorizontal: 16, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: theme.border },
  title: { fontSize: 24, fontWeight: '800', color: theme.textPrimary, textAlign: 'left', writingDirection: 'rtl' },
  subtitle: { fontSize: 14, color: theme.textSecondary, marginTop: 4, textAlign: 'left', writingDirection: 'rtl' },
  emptyState: { alignItems: 'center', paddingTop: 60, paddingHorizontal: 32 },
  emptyIcon: { width: 100, height: 100, borderRadius: 50, backgroundColor: theme.backgroundSecondary, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: theme.textPrimary, textAlign: 'center', writingDirection: 'rtl' },
  emptySubtitle: { fontSize: 14, color: theme.textSecondary, textAlign: 'center', marginTop: 8, lineHeight: 22, writingDirection: 'rtl' },
  favCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF', borderRadius: theme.borderRadius.large, padding: 12, marginBottom: 10, gap: 12, ...theme.shadows.card },
  favImage: { width: 80, height: 80, borderRadius: theme.borderRadius.medium, backgroundColor: theme.backgroundSecondary },
  favInfo: { flex: 1 },
  favBrand: { fontSize: 11, fontWeight: '600', color: theme.primaryLight, textTransform: 'uppercase' },
  favModel: { fontSize: 15, fontWeight: '600', color: theme.textPrimary, marginTop: 2, textAlign: 'left', writingDirection: 'rtl' },
  favSpecs: { fontSize: 12, color: theme.textSecondary, marginTop: 2 },
  favPrice: { fontSize: 16, fontWeight: '700', color: theme.primary, marginTop: 4, textAlign: 'left', writingDirection: 'rtl' },
  favMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  favLocation: { fontSize: 11, color: theme.textMuted, flex: 1 },
  favTime: { fontSize: 10, color: theme.textMuted },
  removeBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: `${theme.danger}08`, alignItems: 'center', justifyContent: 'center' },
});
