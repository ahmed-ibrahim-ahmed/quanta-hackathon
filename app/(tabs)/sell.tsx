import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  StyleSheet,
  Platform,
  KeyboardAvoidingView,
  Modal,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { theme } from '@/constants/theme';
import { BRANDS, RAM_OPTIONS, STORAGE_OPTIONS, CONDITIONS, STATES_CITIES } from '@/constants/config';
import { useApp } from '@/contexts/AppContext';
import { useAlert } from '@/template';
import * as ImagePicker from 'expo-image-picker';

type DropdownField = 'brand' | 'ram' | 'storage' | 'condition' | 'state' | 'city' | null;

export default function SellScreen() {
  const insets = useSafeAreaInsets();
  const { user, addProduct } = useApp();
  const { showAlert } = useAlert();

  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [ram, setRam] = useState('');
  const [storage, setStorage] = useState('');
  const [condition, setCondition] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [contactNumber, setContactNumber] = useState(user.phone);
  const [selectedState, setSelectedState] = useState(user.state);
  const [selectedCity, setSelectedCity] = useState(user.city);
  const [activeDropdown, setActiveDropdown] = useState<DropdownField>(null);
  const [submitted, setSubmitted] = useState(false);
  const [images, setImages] = useState<string[]>([]);

  const pickImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        quality: 0.8,
        selectionLimit: 6 - images.length,
      });
      if (!result.canceled && result.assets) {
        const newUris = result.assets.map((a) => a.uri);
        setImages((prev) => [...prev, ...newUris].slice(0, 6));
      }
    } catch {
      showAlert('خطأ', 'لم نتمكن من فتح معرض الصور');
    }
  };

  const removeImage = (index: number) => {
    setImages((prev) => prev.filter((_, i) => i !== index));
  };

  const validate = () => {
    if (!brand || !model.trim() || !ram || !storage || !condition || !price.trim() || !contactNumber.trim()) {
      return false;
    }
    if (images.length < 1) return false;
    const numPrice = parseFloat(price);
    if (isNaN(numPrice) || numPrice <= 0) return false;
    return true;
  };

  const handleSubmit = useCallback(() => {
    setSubmitted(true);
    if (!validate()) {
      showAlert('تنبيه', 'يرجى ملء جميع الحقول المطلوبة وإضافة صورة واحدة على الأقل');
      return;
    }

    const FALLBACK_IMAGES = [
      'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=400&h=400&fit=crop',
      'https://images.unsplash.com/photo-1574944985070-8f3ebc6b79d2?w=400&h=400&fit=crop',
      'https://images.unsplash.com/photo-1598327105666-5b89351aff97?w=400&h=400&fit=crop',
    ];

    const finalImages = images.length > 0 ? images : FALLBACK_IMAGES;

    addProduct({
      brand,
      model: model.trim(),
      ram,
      storage,
      condition: condition as any,
      description: description.trim(),
      images: finalImages,
      price: parseFloat(price),
      contactNumber: contactNumber.trim(),
      city: selectedCity,
      state: selectedState,
    });

    showAlert('تم بنجاح', 'تم نشر إعلانك بنجاح وسيظهر للمستخدمين في منطقتك.');
    setBrand('');
    setModel('');
    setRam('');
    setStorage('');
    setCondition('');
    setDescription('');
    setPrice('');
    setImages([]);
    setSubmitted(false);
  }, [brand, model, ram, storage, condition, description, price, contactNumber, selectedCity, selectedState, images, addProduct, showAlert]);

  const getDropdownOptions = (): { label: string; value: string }[] => {
    switch (activeDropdown) {
      case 'brand': return BRANDS.map((b) => ({ label: b, value: b }));
      case 'ram': return RAM_OPTIONS.map((r) => ({ label: r, value: r }));
      case 'storage': return STORAGE_OPTIONS.map((s) => ({ label: s, value: s }));
      case 'condition': return CONDITIONS.map((c) => ({ label: c.label, value: c.id }));
      case 'state': return Object.keys(STATES_CITIES).map((s) => ({ label: s, value: s }));
      case 'city': return (STATES_CITIES[selectedState] || []).map((c) => ({ label: c, value: c }));
      default: return [];
    }
  };

  const handleDropdownSelect = (value: string) => {
    switch (activeDropdown) {
      case 'brand': setBrand(value); break;
      case 'ram': setRam(value); break;
      case 'storage': setStorage(value); break;
      case 'condition': setCondition(value); break;
      case 'state': setSelectedState(value); setSelectedCity(''); break;
      case 'city': setSelectedCity(value); break;
    }
    setActiveDropdown(null);
  };

  const getDropdownTitle = () => {
    const titles: Record<string, string> = { brand: 'الشركة المصنعة', ram: 'ذاكرة الوصول العشوائي', storage: 'سعة التخزين', condition: 'حالة الجهاز', state: 'الولاية', city: 'المدينة' };
    return titles[activeDropdown || ''] || '';
  };

  const getConditionLabel = (id: string) => CONDITIONS.find((c) => c.id === id)?.label || '';

  const isFieldError = (value: string) => submitted && !value;

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>إضافة إعلان جديد</Text>
        <Text style={styles.subtitle}>أضف هاتفك للبيع عبر المنصة</Text>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 100, paddingTop: 16 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Brand */}
          <Text style={styles.fieldLabel}>الشركة المصنعة *</Text>
          <Pressable style={[styles.dropdown, isFieldError(brand) && styles.fieldError]} onPress={() => setActiveDropdown('brand')}>
            <Text style={[styles.dropdownText, !brand && styles.placeholderText]}>{brand || 'اختر الشركة المصنعة'}</Text>
            <MaterialIcons name="keyboard-arrow-down" size={24} color={theme.textMuted} />
          </Pressable>

          {/* Model */}
          <Text style={styles.fieldLabel}>موديل الهاتف *</Text>
          <TextInput style={[styles.textInput, isFieldError(model.trim()) && styles.fieldError]} placeholder="مثال: iPhone 15 Pro Max" placeholderTextColor={theme.textMuted} value={model} onChangeText={setModel} textAlign="right" />

          {/* RAM & Storage */}
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>الرام *</Text>
              <Pressable style={[styles.dropdown, isFieldError(ram) && styles.fieldError]} onPress={() => setActiveDropdown('ram')}>
                <Text style={[styles.dropdownText, !ram && styles.placeholderText]}>{ram || 'اختر'}</Text>
                <MaterialIcons name="keyboard-arrow-down" size={20} color={theme.textMuted} />
              </Pressable>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>التخزين *</Text>
              <Pressable style={[styles.dropdown, isFieldError(storage) && styles.fieldError]} onPress={() => setActiveDropdown('storage')}>
                <Text style={[styles.dropdownText, !storage && styles.placeholderText]}>{storage || 'اختر'}</Text>
                <MaterialIcons name="keyboard-arrow-down" size={20} color={theme.textMuted} />
              </Pressable>
            </View>
          </View>

          {/* Condition */}
          <Text style={styles.fieldLabel}>حالة الجهاز *</Text>
          <Pressable style={[styles.dropdown, isFieldError(condition) && styles.fieldError]} onPress={() => setActiveDropdown('condition')}>
            <Text style={[styles.dropdownText, !condition && styles.placeholderText]}>{condition ? getConditionLabel(condition) : 'اختر حالة الجهاز'}</Text>
            <MaterialIcons name="keyboard-arrow-down" size={24} color={theme.textMuted} />
          </Pressable>

          {/* Price */}
          <Text style={styles.fieldLabel}>السعر (ج.س) *</Text>
          <TextInput style={[styles.textInput, isFieldError(price.trim()) && styles.fieldError]} placeholder="أدخل السعر بالجنيه السوداني" placeholderTextColor={theme.textMuted} value={price} onChangeText={(t) => setPrice(t.replace(/[^0-9]/g, ''))} keyboardType="numeric" textAlign="right" />

          {/* Contact Number */}
          <Text style={styles.fieldLabel}>رقم التواصل (واتساب/اتصال) *</Text>
          <TextInput style={[styles.textInput, isFieldError(contactNumber.trim()) && styles.fieldError]} placeholder="+249912345678" placeholderTextColor={theme.textMuted} value={contactNumber} onChangeText={setContactNumber} keyboardType="phone-pad" textAlign="right" />

          {/* Description */}
          <Text style={styles.fieldLabel}>ملاحظات البائع</Text>
          <TextInput style={[styles.textInput, styles.multiline]} placeholder="أضف أي ملاحظات عن الجهاز (عيوب، مميزات إضافية...)" placeholderTextColor={theme.textMuted} value={description} onChangeText={setDescription} multiline numberOfLines={4} textAlignVertical="top" textAlign="right" />

          {/* Photos */}
          <Text style={styles.fieldLabel}>صور الجهاز (1-6 صور) *</Text>
          <View style={styles.photoRow}>
            {images.map((uri, i) => (
              <View key={i} style={styles.photoThumb}>
                <Image source={{ uri }} style={styles.photoThumbImage} contentFit="cover" />
                <Pressable style={styles.photoRemove} onPress={() => removeImage(i)}>
                  <MaterialIcons name="close" size={14} color="#FFF" />
                </Pressable>
              </View>
            ))}
            {images.length < 6 ? (
              <Pressable style={[styles.photoBox, submitted && images.length === 0 && styles.fieldError]} onPress={pickImage}>
                <MaterialIcons name="add-a-photo" size={28} color={theme.primaryLight} />
                <Text style={styles.photoLabel}>إضافة</Text>
              </Pressable>
            ) : null}
          </View>

          {/* Location */}
          <View style={styles.divider} />
          <Text style={styles.sectionLabel}>الموقع الجغرافي</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>الولاية</Text>
              <Pressable style={styles.dropdown} onPress={() => setActiveDropdown('state')}>
                <Text style={styles.dropdownText}>{selectedState}</Text>
                <MaterialIcons name="keyboard-arrow-down" size={20} color={theme.textMuted} />
              </Pressable>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>المدينة</Text>
              <Pressable style={styles.dropdown} onPress={() => setActiveDropdown('city')}>
                <Text style={[styles.dropdownText, !selectedCity && styles.placeholderText]}>{selectedCity || 'اختر'}</Text>
                <MaterialIcons name="keyboard-arrow-down" size={20} color={theme.textMuted} />
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Submit CTA */}
      <View style={[styles.ctaContainer, { paddingBottom: insets.bottom + 12 }]}>
        <Pressable style={styles.submitButton} onPress={handleSubmit}>
          <MaterialIcons name="publish" size={22} color="#FFF" />
          <Text style={styles.submitText}>نشر الإعلان</Text>
        </Pressable>
      </View>

      {/* Dropdown Modal */}
      <Modal visible={activeDropdown !== null} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Pressable onPress={() => setActiveDropdown(null)}>
                <MaterialIcons name="close" size={24} color={theme.textPrimary} />
              </Pressable>
              <Text style={styles.modalTitle}>{getDropdownTitle()}</Text>
              <View style={{ width: 24 }} />
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              {getDropdownOptions().map((option) => (
                <Pressable key={option.value} style={styles.modalOption} onPress={() => handleDropdownSelect(option.value)}>
                  <Text style={styles.modalOptionText}>{option.label}</Text>
                  {((activeDropdown === 'brand' && brand === option.value) ||
                    (activeDropdown === 'ram' && ram === option.value) ||
                    (activeDropdown === 'storage' && storage === option.value) ||
                    (activeDropdown === 'condition' && condition === option.value) ||
                    (activeDropdown === 'state' && selectedState === option.value) ||
                    (activeDropdown === 'city' && selectedCity === option.value)) ? (
                    <MaterialIcons name="check-circle" size={22} color={theme.primary} />
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.background },
  header: { backgroundColor: '#FFF', paddingHorizontal: 16, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: theme.border },
  title: { fontSize: 24, fontWeight: '800', color: theme.textPrimary, textAlign: 'left', writingDirection: 'rtl' },
  subtitle: { fontSize: 14, color: theme.textSecondary, marginTop: 4, textAlign: 'left', writingDirection: 'rtl' },
  fieldLabel: { fontSize: 14, fontWeight: '600', color: theme.textPrimary, marginBottom: 8, marginTop: 16, textAlign: 'left', writingDirection: 'rtl' },
  sectionLabel: { fontSize: 16, fontWeight: '700', color: theme.textPrimary, marginBottom: 4, textAlign: 'left', writingDirection: 'rtl' },
  dropdown: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, borderWidth: 1.5, borderColor: theme.border, paddingHorizontal: 14, height: 50 },
  dropdownText: { fontSize: 15, color: theme.textPrimary, writingDirection: 'rtl' },
  placeholderText: { color: theme.textMuted },
  textInput: { backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, borderWidth: 1.5, borderColor: theme.border, paddingHorizontal: 14, height: 50, fontSize: 15, color: theme.textPrimary, writingDirection: 'rtl' },
  multiline: { height: 100, paddingTop: 14 },
  fieldError: { borderColor: theme.danger },
  row: { flexDirection: 'row', gap: 12 },
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoBox: { width: 90, height: 90, backgroundColor: '#FFF', borderRadius: theme.borderRadius.medium, borderWidth: 2, borderColor: theme.border, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 4 },
  photoLabel: { fontSize: 11, color: theme.textSecondary, fontWeight: '500' },
  photoThumb: { position: 'relative', width: 90, height: 90, borderRadius: theme.borderRadius.medium, overflow: 'hidden' },
  photoThumbImage: { width: 90, height: 90 },
  photoRemove: { position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  divider: { height: 1, backgroundColor: theme.border, marginVertical: 20 },
  ctaContainer: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: '#FFF', paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: theme.border },
  submitButton: { backgroundColor: theme.primary, borderRadius: theme.borderRadius.medium, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  submitText: { fontSize: 16, fontWeight: '700', color: '#FFF' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#FFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '60%', paddingHorizontal: 20 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 18, borderBottomWidth: 1, borderBottomColor: theme.border },
  modalTitle: { fontSize: 18, fontWeight: '700', color: theme.textPrimary, writingDirection: 'rtl' },
  modalOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: theme.borderLight },
  modalOptionText: { fontSize: 16, color: theme.textPrimary, writingDirection: 'rtl' },
});
