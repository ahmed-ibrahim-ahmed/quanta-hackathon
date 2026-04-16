import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
  TextInput,
  Modal,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { theme } from '@/constants/theme';
import { STATES_CITIES, LISTING_STATUS_LABELS } from '@/constants/config';
import { useApp } from '@/contexts/AppContext';
import { formatPrice, getTimeAgo } from '@/services/mockData';
import { useAlert } from '@/template';

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, setUser, getMyListings, updateProductStatus, deleteProduct } = useApp();
  const { showAlert } = useAlert();
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [tempState, setTempState] = useState(user.state);
  const [tempCity, setTempCity] = useState(user.city);
  const [tempName, setTempName] = useState(user.name);
  const [tempPhone, setTempPhone] = useState(user.phone);
  const [tempWhatsapp, setTempWhatsapp] = useState(user.whatsapp);

  const myListings = useMemo(() => getMyListings(), [getMyListings]);
  const activeListings = myListings.filter((p) => p.status === 'active');
  const soldListings = myListings.filter((p) => p.status === 'sold');

  const handleLocationSave = () => {
    setUser({ ...user, state: tempState, city: tempCity });
    setShowLocationModal(false);
  };

  const handleProfileSave = () => {
    if (!tempName.trim() || !tempPhone.trim()) {
      showAlert('خطأ', 'يرجى ملء الاسم ورقم الهاتف');
      return;
    }
    setUser({ ...user, name: tempName.trim(), phone: tempPhone.trim(), whatsapp: tempWhatsapp.trim() || tempPhone.trim() });
    setShowEditProfile(false);
  };

  const handleMarkSold = (productId: string) => {
    showAlert('تأكيد', 'هل تريد تحديد هذا الإعلان كمباع؟', [
      { text: 'إلغاء', style: 'cancel' },
      { text: 'نعم، تم البيع', onPress: () => updateProductStatus(productId, 'sold') },
    ]);
  };

  const handleDelete = (productId: string) => {
    showAlert('حذف الإعلان', 'هل أنت متأكد من حذف هذا الإعلان نهائياً؟', [
      { text: 'إلغاء', style: 'cancel' },
      { text: 'حذف', style: 'destructive', onPress: () => deleteProduct(productId) },
    ]);
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = { active: theme.success, sold: theme.textMuted, deleted: theme.danger };
    return colors[status] || theme.textSecondary;
  };

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Profile Header */}
        <View style={styles.profileHeader}>
          <View style={styles.avatarContainer}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{user.name.charAt(0)}</Text>
            </View>
            {user.type === 'verified_merchant' ? (
              <View style={styles.verifiedBadge}>
                <MaterialIcons name="verified" size={20} color={theme.verified} />
              </View>
            ) : null}
          </View>
          <Text style={styles.userName}>{user.name}</Text>
          {user.type === 'verified_merchant' ? (
            <View style={styles.merchantTag}>
              <MaterialIcons name="verified" size={12} color={theme.verified} />
              <Text style={styles.merchantTagText}>تاجر موثق</Text>
            </View>
          ) : null}
          <Text style={styles.userPhone}>{user.phone}</Text>
          <View style={styles.locationBadge}>
            <MaterialIcons name="location-on" size={14} color={theme.primaryLight} />
            <Text style={styles.locationBadgeText}>{user.city}، {user.state}</Text>
            <Pressable onPress={() => setShowLocationModal(true)}>
              <MaterialIcons name="edit" size={14} color={theme.primaryLight} />
            </Pressable>
          </View>
          <Pressable style={styles.editProfileBtn} onPress={() => setShowEditProfile(true)}>
            <MaterialIcons name="edit" size={16} color={theme.primary} />
            <Text style={styles.editProfileText}>تعديل الحساب</Text>
          </Pressable>
        </View>

        {/* Stats */}
        <View style={styles.statsRow}>
          <View style={styles.statBox}>
            <Text style={styles.statNum}>{activeListings.length}</Text>
            <Text style={styles.statLbl}>إعلان نشط</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statNum}>{soldListings.length}</Text>
            <Text style={styles.statLbl}>تم بيعه</Text>
          </View>
          {user.rating ? (
            <View style={styles.statBox}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                <Text style={styles.statNum}>{user.rating}</Text>
                <MaterialIcons name="star" size={16} color={theme.accent} />
              </View>
              <Text style={styles.statLbl}>التقييم</Text>
            </View>
          ) : null}
        </View>

        {/* My Listings */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>إعلاناتي</Text>
          {myListings.length === 0 ? (
            <View style={styles.emptyListings}>
              <MaterialIcons name="inventory-2" size={40} color={theme.textMuted} />
              <Text style={styles.emptyListingText}>لم تنشر أي إعلانات بعد</Text>
            </View>
          ) : (
            myListings.map((product) => (
              <View key={product.id} style={styles.listingCard}>
                <Pressable style={styles.listingTop} onPress={() => router.push(`/product/${product.id}`)}>
                  <Image source={{ uri: product.images[0] }} style={styles.listingImage} contentFit="cover" />
                  <View style={styles.listingInfo}>
                    <Text style={styles.listingModel} numberOfLines={1}>{product.brand} {product.model}</Text>
                    <Text style={styles.listingSpecs}>{product.ram} • {product.storage}</Text>
                    <Text style={styles.listingPrice}>{formatPrice(product.price)}</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                      <View style={[styles.statusDot, { backgroundColor: getStatusColor(product.status) }]} />
                      <Text style={[styles.statusLabel, { color: getStatusColor(product.status) }]}>{LISTING_STATUS_LABELS[product.status]}</Text>
                      <Text style={styles.listingTime}>{getTimeAgo(product.createdAt)}</Text>
                    </View>
                  </View>
                </Pressable>
                {product.status === 'active' ? (
                  <View style={styles.listingActions}>
                    <Pressable style={styles.soldBtn} onPress={() => handleMarkSold(product.id)}>
                      <MaterialIcons name="check-circle" size={16} color={theme.success} />
                      <Text style={styles.soldBtnText}>تم البيع</Text>
                    </Pressable>
                    <Pressable style={styles.deleteBtn} onPress={() => handleDelete(product.id)}>
                      <MaterialIcons name="delete-outline" size={16} color={theme.danger} />
                      <Text style={styles.deleteBtnText}>حذف</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ))
          )}
        </View>

        {/* Settings */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>الإعدادات</Text>
          <Pressable style={styles.settingsRow} onPress={() => setShowLocationModal(true)}>
            <View style={[styles.settingsIcon, { backgroundColor: `${theme.primary}10` }]}><MaterialIcons name="location-on" size={20} color={theme.primary} /></View>
            <View style={styles.settingsInfo}><Text style={styles.settingsLabel}>الموقع الجغرافي</Text><Text style={styles.settingsValue}>{user.city}، {user.state}</Text></View>
            <MaterialIcons name="chevron-left" size={22} color={theme.textMuted} />
          </Pressable>
          <Pressable style={styles.settingsRow}>
            <View style={[styles.settingsIcon, { backgroundColor: `${theme.secondary}10` }]}><MaterialIcons name="notifications" size={20} color={theme.secondary} /></View>
            <View style={styles.settingsInfo}><Text style={styles.settingsLabel}>الإشعارات</Text><Text style={styles.settingsValue}>مفعّلة</Text></View>
            <MaterialIcons name="chevron-left" size={22} color={theme.textMuted} />
          </Pressable>
          <Pressable style={styles.settingsRow}>
            <View style={[styles.settingsIcon, { backgroundColor: `${theme.info}10` }]}><MaterialIcons name="help-outline" size={20} color={theme.info} /></View>
            <View style={styles.settingsInfo}><Text style={styles.settingsLabel}>المساعدة والدعم</Text><Text style={styles.settingsValue}>الأسئلة الشائعة</Text></View>
            <MaterialIcons name="chevron-left" size={22} color={theme.textMuted} />
          </Pressable>
        </View>

        {/* About */}
        <View style={styles.section}>
          <View style={styles.aboutCard}>
            <Text style={styles.aboutTitle}>Vizzo</Text>
            <Text style={styles.aboutVersion}>الإصدار 2.0.0</Text>
            <Text style={styles.aboutDesc}>منصة إعلانات مبوبة متقدمة لبيع وشراء الهواتف الذكية — تواصل مباشر وآمن</Text>
          </View>
        </View>
      </ScrollView>

      {/* Location Modal */}
      <Modal visible={showLocationModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Pressable onPress={() => setShowLocationModal(false)}><MaterialIcons name="close" size={24} color={theme.textPrimary} /></Pressable>
              <Text style={styles.modalTitle}>تعديل الموقع</Text>
              <Pressable onPress={handleLocationSave}><Text style={styles.saveText}>حفظ</Text></Pressable>
            </View>
            <Text style={styles.modalFieldLabel}>الولاية</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 8 }}>
              {Object.keys(STATES_CITIES).map((state) => (
                <Pressable key={state} style={[styles.locationChip, tempState === state && styles.locationChipActive]} onPress={() => { setTempState(state); setTempCity(''); }}>
                  <Text style={[styles.locationChipText, tempState === state && styles.locationChipTextActive]}>{state}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Text style={[styles.modalFieldLabel, { marginTop: 16 }]}>المدينة</Text>
            <View style={styles.cityGrid}>
              {(STATES_CITIES[tempState] || []).map((city) => (
                <Pressable key={city} style={[styles.locationChip, tempCity === city && styles.locationChipActive]} onPress={() => setTempCity(city)}>
                  <Text style={[styles.locationChipText, tempCity === city && styles.locationChipTextActive]}>{city}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      </Modal>

      {/* Edit Profile Modal */}
      <Modal visible={showEditProfile} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Pressable onPress={() => setShowEditProfile(false)}><MaterialIcons name="close" size={24} color={theme.textPrimary} /></Pressable>
              <Text style={styles.modalTitle}>تعديل الحساب</Text>
              <Pressable onPress={handleProfileSave}><Text style={styles.saveText}>حفظ</Text></Pressable>
            </View>
            <Text style={styles.modalFieldLabel}>الاسم</Text>
            <TextInput style={styles.modalInput} value={tempName} onChangeText={setTempName} textAlign="right" />
            <Text style={styles.modalFieldLabel}>رقم الهاتف</Text>
            <TextInput style={styles.modalInput} value={tempPhone} onChangeText={setTempPhone} keyboardType="phone-pad" textAlign="right" />
            <Text style={styles.modalFieldLabel}>رقم الواتساب</Text>
            <TextInput style={styles.modalInput} value={tempWhatsapp} onChangeText={setTempWhatsapp} keyboardType="phone-pad" textAlign="right" placeholder="نفس رقم الهاتف إن لم يكن مختلفاً" placeholderTextColor={theme.textMuted} />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.background },
  profileHeader: { backgroundColor: '#FFF', alignItems: 'center', paddingTop: 24, paddingBottom: 20, borderBottomWidth: 1, borderBottomColor: theme.border },
  avatarContainer: { position: 'relative', marginBottom: 12 },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: theme.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 32, fontWeight: '700', color: '#FFF' },
  verifiedBadge: { position: 'absolute', bottom: 0, right: -2, backgroundColor: '#FFF', borderRadius: 12, padding: 2 },
  userName: { fontSize: 20, fontWeight: '700', color: theme.textPrimary, writingDirection: 'rtl' },
  merchantTag: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: theme.verifiedBg, borderRadius: theme.borderRadius.full },
  merchantTagText: { fontSize: 12, fontWeight: '600', color: theme.verified },
  userPhone: { fontSize: 14, color: theme.textSecondary, marginTop: 4 },
  locationBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: `${theme.primary}08`, borderRadius: theme.borderRadius.full },
  locationBadgeText: { fontSize: 13, color: theme.primaryLight, fontWeight: '500' },
  editProfileBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 12, paddingHorizontal: 16, paddingVertical: 8, borderWidth: 1.5, borderColor: theme.primary, borderRadius: theme.borderRadius.full },
  editProfileText: { fontSize: 13, fontWeight: '600', color: theme.primary },
  statsRow: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, marginTop: 16 },
  statBox: { flex: 1, backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, padding: 14, alignItems: 'center', ...theme.shadows.card },
  statNum: { fontSize: 22, fontWeight: '700', color: theme.textPrimary },
  statLbl: { fontSize: 11, color: theme.textSecondary, fontWeight: '500', marginTop: 2 },
  section: { paddingHorizontal: 16, marginTop: 24 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: theme.textPrimary, marginBottom: 12, textAlign: 'left', writingDirection: 'rtl' },
  emptyListings: { alignItems: 'center', paddingVertical: 30, backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, ...theme.shadows.card },
  emptyListingText: { fontSize: 14, color: theme.textMuted, marginTop: 8 },
  listingCard: { backgroundColor: '#FFF', borderRadius: theme.borderRadius.large, marginBottom: 10, overflow: 'hidden', ...theme.shadows.card },
  listingTop: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12 },
  listingImage: { width: 64, height: 64, borderRadius: theme.borderRadius.medium, backgroundColor: theme.backgroundSecondary },
  listingInfo: { flex: 1 },
  listingModel: { fontSize: 15, fontWeight: '600', color: theme.textPrimary, textAlign: 'left', writingDirection: 'rtl' },
  listingSpecs: { fontSize: 12, color: theme.textSecondary, marginTop: 2 },
  listingPrice: { fontSize: 16, fontWeight: '700', color: theme.primary, marginTop: 2, textAlign: 'left', writingDirection: 'rtl' },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  statusLabel: { fontSize: 12, fontWeight: '600' },
  listingTime: { fontSize: 10, color: theme.textMuted, marginLeft: 8 },
  listingActions: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: theme.borderLight },
  soldBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 12 },
  soldBtnText: { fontSize: 13, fontWeight: '600', color: theme.success },
  deleteBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 12, borderLeftWidth: 1, borderLeftColor: theme.borderLight },
  deleteBtnText: { fontSize: 13, fontWeight: '600', color: theme.danger },
  settingsRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, padding: 14, marginBottom: 8, gap: 12, ...theme.shadows.card },
  settingsIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  settingsInfo: { flex: 1 },
  settingsLabel: { fontSize: 15, fontWeight: '600', color: theme.textPrimary, writingDirection: 'rtl', textAlign: 'left' },
  settingsValue: { fontSize: 12, color: theme.textSecondary, marginTop: 2, writingDirection: 'rtl', textAlign: 'left' },
  aboutCard: { backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, padding: 20, alignItems: 'center', ...theme.shadows.card },
  aboutTitle: { fontSize: 24, fontWeight: '800', color: theme.primary },
  aboutVersion: { fontSize: 12, color: theme.textMuted, marginTop: 4 },
  aboutDesc: { fontSize: 13, color: theme.textSecondary, textAlign: 'center', marginTop: 12, lineHeight: 20, writingDirection: 'rtl' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#FFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '75%', paddingHorizontal: 20 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: theme.border },
  modalTitle: { fontSize: 18, fontWeight: '700', color: theme.textPrimary, writingDirection: 'rtl' },
  saveText: { fontSize: 15, fontWeight: '600', color: theme.primary },
  modalFieldLabel: { fontSize: 14, fontWeight: '600', color: theme.textPrimary, marginTop: 16, marginBottom: 8, writingDirection: 'rtl', textAlign: 'left' },
  modalInput: { backgroundColor: theme.backgroundSecondary, borderRadius: theme.borderRadius.medium, borderWidth: 1.5, borderColor: theme.border, paddingHorizontal: 14, height: 50, fontSize: 15, color: theme.textPrimary, writingDirection: 'rtl' },
  locationChip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: theme.borderRadius.full, backgroundColor: theme.backgroundSecondary, borderWidth: 1.5, borderColor: 'transparent' },
  locationChipActive: { backgroundColor: `${theme.primary}10`, borderColor: theme.primary },
  locationChipText: { fontSize: 14, color: theme.textSecondary, fontWeight: '500' },
  locationChipTextActive: { color: theme.primary, fontWeight: '600' },
  cityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 },
});
