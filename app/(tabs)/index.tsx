import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  StyleSheet,
  Dimensions,
  Modal,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { theme } from '@/constants/theme';
import { BRANDS, CONDITIONS } from '@/constants/config';
import { useApp } from '@/contexts/AppContext';
import { formatPrice, getTimeAgo } from '@/services/mockData';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CARD_GAP = 12;
const CARD_WIDTH = Math.max(1, (SCREEN_WIDTH - 48 - CARD_GAP) / 2);

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { filters, setFilters, getFilteredProducts, user, toggleFavorite, isFavorite } = useApp();
  const [showFilters, setShowFilters] = useState(false);
  const [searchText, setSearchText] = useState('');

  const filteredProducts = useMemo(() => getFilteredProducts(), [getFilteredProducts]);

  const handleSearch = (text: string) => {
    setSearchText(text);
    setFilters({ ...filters, search: text });
  };

  const clearFilter = (key: string) => {
    setFilters({ ...filters, [key]: '' });
  };

  const activeFiltersCount = [filters.brand, filters.ram, filters.storage, filters.condition].filter(Boolean).length;

  const getConditionLabel = (id: string) => {
    return CONDITIONS.find((c) => c.id === id)?.label || id;
  };

  const getConditionColor = (id: string) => {
    return CONDITIONS.find((c) => c.id === id)?.color || theme.textSecondary;
  };

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.appTitle}>Vizzo</Text>
            <Text style={styles.locationText}>
              <MaterialIcons name="location-on" size={13} color={theme.primaryLight} />
              {' '}{user.city}، {user.state}
            </Text>
          </View>
          <View style={styles.headerBadge}>
            <MaterialIcons name="phone-android" size={20} color={theme.primary} />
          </View>
        </View>

        {/* Search */}
        <View style={styles.searchRow}>
          <View style={styles.searchInput}>
            <MaterialIcons name="search" size={22} color={theme.textMuted} />
            <TextInput
              style={styles.searchField}
              placeholder="ابحث عن هاتف..."
              placeholderTextColor={theme.textMuted}
              value={searchText}
              onChangeText={handleSearch}
              textAlign="right"
            />
          </View>
          <Pressable
            style={[styles.filterButton, activeFiltersCount > 0 && styles.filterButtonActive]}
            onPress={() => setShowFilters(true)}
          >
            <MaterialIcons name="tune" size={22} color={activeFiltersCount > 0 ? '#FFF' : theme.textSecondary} />
            {activeFiltersCount > 0 ? (
              <View style={styles.filterBadge}>
                <Text style={styles.filterBadgeText}>{activeFiltersCount}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>

        {/* Quick filters */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickFilters}
        >
          {['Apple', 'Samsung', 'Xiaomi', 'Huawei', 'Infinix', 'Tecno'].map((brand) => (
            <Pressable
              key={brand}
              style={[
                styles.quickFilterChip,
                filters.brand === brand && styles.quickFilterChipActive,
              ]}
              onPress={() =>
                setFilters({
                  ...filters,
                  brand: filters.brand === brand ? '' : brand,
                })
              }
            >
              <Text
                style={[
                  styles.quickFilterText,
                  filters.brand === brand && styles.quickFilterTextActive,
                ]}
              >
                {brand}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {/* Active Filters Tags */}
      {activeFiltersCount > 0 ? (
        <View style={styles.activeFiltersRow}>
          {filters.brand ? (
            <Pressable style={styles.filterTag} onPress={() => clearFilter('brand')}>
              <Text style={styles.filterTagText}>{filters.brand}</Text>
              <MaterialIcons name="close" size={14} color={theme.primary} />
            </Pressable>
          ) : null}
          {filters.condition ? (
            <Pressable style={styles.filterTag} onPress={() => clearFilter('condition')}>
              <Text style={styles.filterTagText}>{getConditionLabel(filters.condition)}</Text>
              <MaterialIcons name="close" size={14} color={theme.primary} />
            </Pressable>
          ) : null}
          {filters.ram ? (
            <Pressable style={styles.filterTag} onPress={() => clearFilter('ram')}>
              <Text style={styles.filterTagText}>{filters.ram}</Text>
              <MaterialIcons name="close" size={14} color={theme.primary} />
            </Pressable>
          ) : null}
          {filters.storage ? (
            <Pressable style={styles.filterTag} onPress={() => clearFilter('storage')}>
              <Text style={styles.filterTagText}>{filters.storage}</Text>
              <MaterialIcons name="close" size={14} color={theme.primary} />
            </Pressable>
          ) : null}
          <Pressable onPress={() => setFilters({ brand: '', ram: '', storage: '', condition: '', search: '' })}>
            <Text style={styles.clearAllText}>مسح الكل</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Results count */}
      <View style={styles.resultsBar}>
        <Text style={styles.resultsCount}>{filteredProducts.length} إعلان متاح</Text>
      </View>

      {/* Products Grid */}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: insets.bottom + 16,
        }}
        showsVerticalScrollIndicator={false}
      >
        {filteredProducts.length === 0 ? (
          <View style={styles.emptyState}>
            <Image
              source={require('@/assets/images/empty-state.png')}
              style={styles.emptyImage}
              contentFit="contain"
            />
            <Text style={styles.emptyTitle}>لا توجد إعلانات متاحة</Text>
            <Text style={styles.emptySubtitle}>
              جرّب تغيير الفلاتر أو البحث بكلمات مختلفة
            </Text>
          </View>
        ) : (
          <View style={styles.grid}>
            {filteredProducts.map((product) => (
              <Pressable
                key={product.id}
                style={styles.productCard}
                onPress={() => router.push(`/product/${product.id}`)}
              >
                <View style={styles.imageContainer}>
                  <Image
                    source={{ uri: product.images[0] }}
                    style={styles.productImage}
                    contentFit="cover"
                  />
                  <View
                    style={[
                      styles.conditionBadge,
                      { backgroundColor: getConditionColor(product.condition) },
                    ]}
                  >
                    <Text style={styles.conditionBadgeText}>
                      {product.condition === 'new' ? 'جديد' : 'مستعمل'}
                    </Text>
                  </View>
                  {product.sellerType === 'verified_merchant' ? (
                    <View style={styles.verifiedOverlay}>
                      <MaterialIcons name="verified" size={14} color={theme.verified} />
                    </View>
                  ) : null}
                  <Pressable
                    style={styles.favOverlay}
                    onPress={(e) => {
                      e.stopPropagation();
                      toggleFavorite(product.id);
                    }}
                  >
                    <MaterialIcons
                      name={isFavorite(product.id) ? 'favorite' : 'favorite-border'}
                      size={18}
                      color={isFavorite(product.id) ? theme.danger : '#FFF'}
                    />
                  </Pressable>
                </View>
                <View style={styles.cardContent}>
                  <Text style={styles.brandText}>{product.brand}</Text>
                  <Text style={styles.modelText} numberOfLines={1}>
                    {product.model}
                  </Text>
                  <View style={styles.specsRow}>
                    <Text style={styles.specText}>{product.ram}</Text>
                    <View style={styles.specDot} />
                    <Text style={styles.specText}>{product.storage}</Text>
                  </View>
                  <Text style={styles.priceText}>{formatPrice(product.price)}</Text>
                  <View style={styles.locationRow}>
                    <MaterialIcons name="location-on" size={11} color={theme.textMuted} />
                    <Text style={styles.locationSmallText}>{product.city}</Text>
                    <Text style={styles.timeText}>{getTimeAgo(product.createdAt)}</Text>
                  </View>
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Filter Modal */}
      <FilterModal
        visible={showFilters}
        onClose={() => setShowFilters(false)}
        filters={filters}
        setFilters={setFilters}
      />
    </SafeAreaView>
  );
}

function FilterModal({
  visible,
  onClose,
  filters,
  setFilters,
}: {
  visible: boolean;
  onClose: () => void;
  filters: any;
  setFilters: (f: any) => void;
}) {
  const [localFilters, setLocalFilters] = useState(filters);
  const insets = useSafeAreaInsets();

  React.useEffect(() => {
    if (visible) setLocalFilters(filters);
  }, [visible]);

  const apply = () => {
    setFilters(localFilters);
    onClose();
  };

  const reset = () => {
    const cleared = { brand: '', ram: '', storage: '', condition: '', search: filters.search };
    setLocalFilters(cleared);
    setFilters(cleared);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={modalStyles.overlay}>
        <View style={[modalStyles.content, { paddingBottom: insets.bottom + 16 }]}>
          <View style={modalStyles.header}>
            <Pressable onPress={onClose}>
              <MaterialIcons name="close" size={24} color={theme.textPrimary} />
            </Pressable>
            <Text style={modalStyles.title}>تصفية النتائج</Text>
            <Pressable onPress={reset}>
              <Text style={modalStyles.resetText}>إعادة تعيين</Text>
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={modalStyles.sectionTitle}>الشركة المصنعة</Text>
            <View style={modalStyles.optionsGrid}>
              {BRANDS.map((brand) => (
                <Pressable
                  key={brand}
                  style={[
                    modalStyles.optionChip,
                    localFilters.brand === brand && modalStyles.optionChipActive,
                  ]}
                  onPress={() =>
                    setLocalFilters({
                      ...localFilters,
                      brand: localFilters.brand === brand ? '' : brand,
                    })
                  }
                >
                  <Text
                    style={[
                      modalStyles.optionText,
                      localFilters.brand === brand && modalStyles.optionTextActive,
                    ]}
                  >
                    {brand}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={modalStyles.sectionTitle}>حالة الجهاز</Text>
            <View style={modalStyles.optionsGrid}>
              {CONDITIONS.map((cond) => (
                <Pressable
                  key={cond.id}
                  style={[
                    modalStyles.optionChip,
                    localFilters.condition === cond.id && modalStyles.optionChipActive,
                  ]}
                  onPress={() =>
                    setLocalFilters({
                      ...localFilters,
                      condition: localFilters.condition === cond.id ? '' : cond.id,
                    })
                  }
                >
                  <Text
                    style={[
                      modalStyles.optionText,
                      localFilters.condition === cond.id && modalStyles.optionTextActive,
                    ]}
                  >
                    {cond.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={modalStyles.sectionTitle}>الرام</Text>
            <View style={modalStyles.optionsGrid}>
              {['4GB', '6GB', '8GB', '12GB', '16GB'].map((ram) => (
                <Pressable
                  key={ram}
                  style={[
                    modalStyles.optionChip,
                    localFilters.ram === ram && modalStyles.optionChipActive,
                  ]}
                  onPress={() =>
                    setLocalFilters({
                      ...localFilters,
                      ram: localFilters.ram === ram ? '' : ram,
                    })
                  }
                >
                  <Text
                    style={[
                      modalStyles.optionText,
                      localFilters.ram === ram && modalStyles.optionTextActive,
                    ]}
                  >
                    {ram}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={modalStyles.sectionTitle}>سعة التخزين</Text>
            <View style={modalStyles.optionsGrid}>
              {['64GB', '128GB', '256GB', '512GB', '1TB'].map((storage) => (
                <Pressable
                  key={storage}
                  style={[
                    modalStyles.optionChip,
                    localFilters.storage === storage && modalStyles.optionChipActive,
                  ]}
                  onPress={() =>
                    setLocalFilters({
                      ...localFilters,
                      storage: localFilters.storage === storage ? '' : storage,
                    })
                  }
                >
                  <Text
                    style={[
                      modalStyles.optionText,
                      localFilters.storage === storage && modalStyles.optionTextActive,
                    ]}
                  >
                    {storage}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>

          <Pressable style={modalStyles.applyButton} onPress={apply}>
            <Text style={modalStyles.applyButtonText}>تطبيق الفلاتر</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.background },
  header: { backgroundColor: '#FFF', paddingHorizontal: 16, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: theme.border },
  headerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, marginBottom: 12 },
  appTitle: { fontSize: 28, fontWeight: '800', color: theme.primary, textAlign: 'left', writingDirection: 'rtl' },
  locationText: { fontSize: 13, color: theme.textSecondary, marginTop: 2, textAlign: 'left', writingDirection: 'rtl' },
  headerBadge: { width: 40, height: 40, borderRadius: 20, backgroundColor: `${theme.primary}10`, alignItems: 'center', justifyContent: 'center' },
  searchRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  searchInput: { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.backgroundSecondary, borderRadius: theme.borderRadius.medium, paddingHorizontal: 14, height: 46, gap: 8 },
  searchField: { flex: 1, fontSize: 15, color: theme.textPrimary, writingDirection: 'rtl' },
  filterButton: { width: 46, height: 46, borderRadius: theme.borderRadius.medium, backgroundColor: theme.backgroundSecondary, alignItems: 'center', justifyContent: 'center' },
  filterButtonActive: { backgroundColor: theme.primary },
  filterBadge: { position: 'absolute', top: 4, right: 4, backgroundColor: theme.accent, borderRadius: 8, width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  filterBadgeText: { fontSize: 10, color: '#FFF', fontWeight: '700' },
  quickFilters: { paddingVertical: 4, gap: 8, paddingBottom: 10 },
  quickFilterChip: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: theme.borderRadius.full, backgroundColor: theme.backgroundSecondary },
  quickFilterChipActive: { backgroundColor: theme.primary },
  quickFilterText: { fontSize: 13, fontWeight: '600', color: theme.textSecondary },
  quickFilterTextActive: { color: '#FFF' },
  activeFiltersRow: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, paddingVertical: 8, gap: 8, alignItems: 'center' },
  filterTag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: `${theme.primary}10`, borderRadius: theme.borderRadius.full, borderWidth: 1, borderColor: `${theme.primary}30` },
  filterTagText: { fontSize: 12, color: theme.primary, fontWeight: '600' },
  clearAllText: { fontSize: 13, color: theme.danger, fontWeight: '600' },
  resultsBar: { paddingHorizontal: 16, paddingVertical: 8 },
  resultsCount: { fontSize: 13, color: theme.textSecondary, fontWeight: '500', textAlign: 'left', writingDirection: 'rtl' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: CARD_GAP },
  productCard: { width: CARD_WIDTH, backgroundColor: '#FFF', borderRadius: theme.borderRadius.large, overflow: 'hidden', ...theme.shadows.card },
  imageContainer: { position: 'relative' },
  productImage: { width: '100%', height: CARD_WIDTH, backgroundColor: theme.backgroundSecondary },
  conditionBadge: { position: 'absolute', top: 8, left: 8, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  conditionBadgeText: { fontSize: 10, fontWeight: '700', color: '#FFF' },
  verifiedOverlay: { position: 'absolute', bottom: 8, left: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFF', alignItems: 'center', justifyContent: 'center' },
  favOverlay: { position: 'absolute', top: 8, right: 8, width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'center', justifyContent: 'center' },
  cardContent: { padding: 10 },
  brandText: { fontSize: 11, fontWeight: '600', color: theme.primaryLight, textTransform: 'uppercase', textAlign: 'left', writingDirection: 'rtl' },
  modelText: { fontSize: 14, fontWeight: '600', color: theme.textPrimary, marginTop: 2, textAlign: 'left', writingDirection: 'rtl' },
  specsRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  specText: { fontSize: 11, color: theme.textSecondary, fontWeight: '500' },
  specDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: theme.textMuted },
  priceText: { fontSize: 16, fontWeight: '700', color: theme.primary, marginTop: 6, textAlign: 'left', writingDirection: 'rtl' },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  locationSmallText: { fontSize: 11, color: theme.textMuted, flex: 1 },
  timeText: { fontSize: 10, color: theme.textMuted },
  emptyState: { alignItems: 'center', paddingTop: 40, paddingHorizontal: 32 },
  emptyImage: { width: 200, height: 200, marginBottom: 20 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: theme.textPrimary, textAlign: 'center', writingDirection: 'rtl' },
  emptySubtitle: { fontSize: 14, color: theme.textSecondary, textAlign: 'center', marginTop: 8, writingDirection: 'rtl' },
});

const modalStyles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  content: { backgroundColor: '#FFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '85%', paddingHorizontal: 20 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: theme.border },
  title: { fontSize: 18, fontWeight: '700', color: theme.textPrimary, writingDirection: 'rtl' },
  resetText: { fontSize: 14, color: theme.danger, fontWeight: '600' },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: theme.textPrimary, marginTop: 20, marginBottom: 12, textAlign: 'left', writingDirection: 'rtl' },
  optionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  optionChip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: theme.borderRadius.medium, backgroundColor: theme.backgroundSecondary, borderWidth: 1.5, borderColor: 'transparent' },
  optionChipActive: { backgroundColor: `${theme.primary}10`, borderColor: theme.primary },
  optionText: { fontSize: 14, color: theme.textSecondary, fontWeight: '500' },
  optionTextActive: { color: theme.primary, fontWeight: '600' },
  applyButton: { backgroundColor: theme.primary, borderRadius: theme.borderRadius.medium, paddingVertical: 16, alignItems: 'center', marginTop: 20 },
  applyButtonText: { fontSize: 16, fontWeight: '700', color: '#FFF' },
});
