import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  Dimensions,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { theme } from '@/constants/theme';
import { CONDITIONS } from '@/constants/config';
import { useApp } from '@/contexts/AppContext';
import { formatPrice, getTimeAgo } from '@/services/mockData';

const { width } = Dimensions.get('window');

export default function ProductDetailScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { getProductById, toggleFavorite, isFavorite } = useApp();
  const [currentImageIndex, setCurrentImageIndex] = useState(0);

  const product = useMemo(() => getProductById(id || ''), [id, getProductById]);

  if (!product) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center', paddingTop: insets.top }]}>
        <Text style={{ fontSize: 16, color: theme.textSecondary }}>الإعلان غير موجود</Text>
        <Pressable onPress={() => router.back()} style={{ marginTop: 16 }}>
          <Text style={{ color: theme.primary, fontWeight: '600' }}>العودة</Text>
        </Pressable>
      </View>
    );
  }

  const conditionInfo = CONDITIONS.find((c) => c.id === product.condition);
  const isVerified = product.sellerType === 'verified_merchant';
  const fav = isFavorite(product.id);

  const openWhatsApp = () => {
    const phone = product.contactNumber.replace(/[^0-9]/g, '');
    const message = encodeURIComponent(`مرحباً، بخصوص إعلانك للهاتف ${product.brand} ${product.model} بسعر ${formatPrice(product.price)} على منصة Vizzo.`);
    Linking.openURL(`https://wa.me/${phone}?text=${message}`);
  };

  const openCall = () => {
    Linking.openURL(`tel:${product.contactNumber}`);
  };

  return (
    <View style={styles.container}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Image Carousel */}
        <View style={styles.imageCarousel}>
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => {
              const index = Math.round(e.nativeEvent.contentOffset.x / width);
              setCurrentImageIndex(index);
            }}
          >
            {product.images.map((img, i) => (
              <Image key={i} source={{ uri: img }} style={styles.carouselImage} contentFit="cover" />
            ))}
          </ScrollView>

          {/* Back Button */}
          <Pressable style={[styles.backButton, { top: insets.top + 10 }]} onPress={() => router.back()}>
            <MaterialIcons name="arrow-forward" size={24} color={theme.textPrimary} />
          </Pressable>

          {/* Fav button on image */}
          <Pressable style={[styles.favButton, { top: insets.top + 10 }]} onPress={() => toggleFavorite(product.id)}>
            <MaterialIcons name={fav ? 'favorite' : 'favorite-border'} size={22} color={fav ? theme.danger : theme.textPrimary} />
          </Pressable>

          {/* Image pagination */}
          <View style={styles.pagination}>
            {product.images.map((_, i) => (
              <View key={i} style={[styles.paginationDot, currentImageIndex === i && styles.paginationDotActive]} />
            ))}
          </View>

          {/* Condition badge */}
          <View style={[styles.conditionOverlay, { backgroundColor: conditionInfo?.color || theme.primary }]}>
            <Text style={styles.conditionOverlayText}>{conditionInfo?.label}</Text>
          </View>
        </View>

        {/* Content */}
        <View style={styles.content}>
          {/* Price */}
          <Text style={styles.price}>{formatPrice(product.price)}</Text>

          {/* Title */}
          <Text style={styles.productTitle}>{product.brand} {product.model}</Text>

          {/* Seller Card */}
          <View style={[styles.sellerCard, isVerified && styles.sellerCardVerified]}>
            <View style={styles.sellerRow}>
              <View style={[styles.sellerAvatar, isVerified && styles.sellerAvatarVerified]}>
                <Text style={[styles.sellerAvatarText, isVerified && { color: theme.verified }]}>
                  {product.sellerName.charAt(0)}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={styles.sellerName}>{product.sellerName}</Text>
                  {isVerified ? (
                    <View style={styles.verifiedTag}>
                      <MaterialIcons name="verified" size={14} color={theme.verified} />
                      <Text style={styles.verifiedTagText}>تاجر موثق</Text>
                    </View>
                  ) : null}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <MaterialIcons name="location-on" size={13} color={theme.textMuted} />
                    <Text style={styles.sellerMeta}>{product.sellerCity}</Text>
                  </View>
                  {product.sellerRating ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                      <MaterialIcons name="star" size={13} color={theme.accent} />
                      <Text style={styles.sellerMeta}>{product.sellerRating}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </View>
            {isVerified ? (
              <View style={styles.verifiedBanner}>
                <MaterialIcons name="shield" size={14} color={theme.verified} />
                <Text style={styles.verifiedBannerText}>هذا البائع موثق ومعتمد من منصة Vizzo</Text>
              </View>
            ) : null}
          </View>

          {/* Specs */}
          <View style={styles.specsCard}>
            <Text style={styles.specsTitle}>المواصفات</Text>
            <View style={styles.specsGrid}>
              <View style={styles.specItem}>
                <MaterialIcons name="memory" size={20} color={theme.primary} />
                <Text style={styles.specLabel}>الرام</Text>
                <Text style={styles.specValue}>{product.ram}</Text>
              </View>
              <View style={styles.specItem}>
                <MaterialIcons name="storage" size={20} color={theme.secondary} />
                <Text style={styles.specLabel}>التخزين</Text>
                <Text style={styles.specValue}>{product.storage}</Text>
              </View>
              <View style={styles.specItem}>
                <MaterialIcons name="phone-android" size={20} color={theme.accent} />
                <Text style={styles.specLabel}>الحالة</Text>
                <Text style={[styles.specValue, { color: conditionInfo?.color }]}>
                  {conditionInfo?.label}
                </Text>
              </View>
              <View style={styles.specItem}>
                <MaterialIcons name="business" size={20} color={theme.info} />
                <Text style={styles.specLabel}>العلامة</Text>
                <Text style={styles.specValue}>{product.brand}</Text>
              </View>
            </View>
          </View>

          {/* Description */}
          {product.description ? (
            <View style={styles.descriptionSection}>
              <Text style={styles.descTitle}>ملاحظات البائع</Text>
              <Text style={styles.descText}>{product.description}</Text>
            </View>
          ) : null}

          {/* Location */}
          <View style={styles.locationCard}>
            <MaterialIcons name="location-on" size={20} color={theme.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.locationTitle}>الموقع</Text>
              <Text style={styles.locationValue}>{product.city}، {product.state}</Text>
            </View>
          </View>

          {/* Time */}
          <View style={styles.timeCard}>
            <MaterialIcons name="schedule" size={16} color={theme.textMuted} />
            <Text style={styles.timeText}>نُشر {getTimeAgo(product.createdAt)}</Text>
          </View>
        </View>
      </ScrollView>

      {/* Bottom CTA - Direct Contact */}
      {product.status === 'active' ? (
        <View style={[styles.bottomCta, { paddingBottom: insets.bottom + 12 }]}>
          <Pressable style={styles.whatsappBtn} onPress={openWhatsApp}>
            <MaterialIcons name="chat" size={20} color="#FFF" />
            <Text style={styles.whatsappBtnText}>واتساب</Text>
          </Pressable>
          <Pressable style={styles.callBtn} onPress={openCall}>
            <MaterialIcons name="phone" size={20} color="#FFF" />
            <Text style={styles.callBtnText}>اتصال</Text>
          </Pressable>
          <Pressable style={[styles.favBtnBottom, fav && styles.favBtnBottomActive]} onPress={() => toggleFavorite(product.id)}>
            <MaterialIcons name={fav ? 'favorite' : 'favorite-border'} size={22} color={fav ? theme.danger : theme.textSecondary} />
          </Pressable>
        </View>
      ) : (
        <View style={[styles.bottomCta, { paddingBottom: insets.bottom + 12, backgroundColor: `${theme.textMuted}10` }]}>
          <View style={styles.soldBar}>
            <MaterialIcons name="check-circle" size={20} color={theme.textMuted} />
            <Text style={styles.soldBarText}>هذا الإعلان لم يعد متاحاً</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFF' },
  imageCarousel: { position: 'relative', backgroundColor: theme.backgroundSecondary },
  carouselImage: { width, height: width * 0.85 },
  backButton: { position: 'absolute', right: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center', ...theme.shadows.card },
  favButton: { position: 'absolute', left: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center', ...theme.shadows.card },
  pagination: { position: 'absolute', bottom: 16, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 6 },
  paginationDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.5)' },
  paginationDotActive: { backgroundColor: '#FFF', width: 24 },
  conditionOverlay: { position: 'absolute', bottom: 16, left: 16, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  conditionOverlayText: { fontSize: 12, fontWeight: '700', color: '#FFF' },
  content: { padding: 16 },
  price: { fontSize: 32, fontWeight: '800', color: theme.primary, writingDirection: 'rtl', textAlign: 'left' },
  productTitle: { fontSize: 22, fontWeight: '700', color: theme.textPrimary, marginTop: 4, writingDirection: 'rtl', textAlign: 'left' },
  sellerCard: { marginTop: 16, borderRadius: theme.borderRadius.large, borderWidth: 1.5, borderColor: theme.border, overflow: 'hidden' },
  sellerCardVerified: { borderColor: `${theme.verified}40`, backgroundColor: theme.verifiedBg },
  sellerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  sellerAvatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: `${theme.primary}15`, alignItems: 'center', justifyContent: 'center' },
  sellerAvatarVerified: { backgroundColor: `${theme.verified}15` },
  sellerAvatarText: { fontSize: 20, fontWeight: '700', color: theme.primary },
  sellerName: { fontSize: 16, fontWeight: '600', color: theme.textPrimary, writingDirection: 'rtl', textAlign: 'left' },
  verifiedTag: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: `${theme.verified}15`, borderRadius: theme.borderRadius.full },
  verifiedTagText: { fontSize: 10, fontWeight: '700', color: theme.verified },
  sellerMeta: { fontSize: 12, color: theme.textSecondary },
  verifiedBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: `${theme.verified}10`, borderTopWidth: 1, borderTopColor: `${theme.verified}20` },
  verifiedBannerText: { fontSize: 12, color: theme.verified, fontWeight: '500', flex: 1, writingDirection: 'rtl', textAlign: 'left' },
  specsCard: { backgroundColor: theme.backgroundSecondary, borderRadius: theme.borderRadius.large, padding: 16, marginTop: 16 },
  specsTitle: { fontSize: 16, fontWeight: '700', color: theme.textPrimary, marginBottom: 14, writingDirection: 'rtl', textAlign: 'left' },
  specsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  specItem: { width: '47%', backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, padding: 14, alignItems: 'center', gap: 6 },
  specLabel: { fontSize: 11, color: theme.textMuted, fontWeight: '500', writingDirection: 'rtl' },
  specValue: { fontSize: 15, fontWeight: '700', color: theme.textPrimary },
  descriptionSection: { marginTop: 16 },
  descTitle: { fontSize: 16, fontWeight: '700', color: theme.textPrimary, marginBottom: 8, writingDirection: 'rtl', textAlign: 'left' },
  descText: { fontSize: 15, color: theme.textSecondary, lineHeight: 24, writingDirection: 'rtl', textAlign: 'left' },
  locationCard: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16, padding: 14, backgroundColor: `${theme.primary}05`, borderRadius: theme.borderRadius.medium, borderWidth: 1, borderColor: `${theme.primary}15` },
  locationTitle: { fontSize: 12, color: theme.textSecondary, writingDirection: 'rtl', textAlign: 'left' },
  locationValue: { fontSize: 15, fontWeight: '600', color: theme.textPrimary, marginTop: 2, writingDirection: 'rtl', textAlign: 'left' },
  timeCard: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, paddingVertical: 8 },
  timeText: { fontSize: 13, color: theme.textMuted },
  bottomCta: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 14, backgroundColor: '#FFF', borderTopWidth: 1, borderTopColor: theme.border, gap: 10 },
  whatsappBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#25D366', borderRadius: theme.borderRadius.medium, paddingVertical: 15 },
  whatsappBtnText: { fontSize: 15, fontWeight: '700', color: '#FFF' },
  callBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: theme.primary, borderRadius: theme.borderRadius.medium, paddingVertical: 15 },
  callBtnText: { fontSize: 15, fontWeight: '700', color: '#FFF' },
  favBtnBottom: { width: 50, height: 50, borderRadius: theme.borderRadius.medium, backgroundColor: theme.backgroundSecondary, borderWidth: 1.5, borderColor: theme.border, alignItems: 'center', justifyContent: 'center' },
  favBtnBottomActive: { backgroundColor: `${theme.danger}08`, borderColor: `${theme.danger}30` },
  soldBar: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14 },
  soldBarText: { fontSize: 15, fontWeight: '600', color: theme.textMuted },
});
