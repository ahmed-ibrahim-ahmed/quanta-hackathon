import React, { createContext, useContext, useState, useCallback, useEffect, ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  User,
  Product,
  ListingStatus,
  CURRENT_USER,
  MOCK_PRODUCTS,
} from '@/services/mockData';

interface Filters {
  brand: string;
  ram: string;
  storage: string;
  condition: string;
  search: string;
}

interface AppContextType {
  user: User;
  setUser: (user: User) => void;
  products: Product[];
  favorites: string[];
  filters: Filters;
  setFilters: (filters: Filters) => void;

  addProduct: (product: Omit<Product, 'id' | 'sellerId' | 'sellerName' | 'sellerPhone' | 'sellerWhatsapp' | 'sellerType' | 'sellerCity' | 'sellerRating' | 'status' | 'createdAt'>) => void;
  updateProductStatus: (productId: string, status: ListingStatus) => void;
  deleteProduct: (productId: string) => void;
  toggleFavorite: (productId: string) => void;
  isFavorite: (productId: string) => boolean;

  getFilteredProducts: () => Product[];
  getMyListings: () => Product[];
  getFavoriteProducts: () => Product[];
  getProductById: (productId: string) => Product | undefined;
}

const defaultFilters: Filters = {
  brand: '',
  ram: '',
  storage: '',
  condition: '',
  search: '',
};

const AppContext = createContext<AppContextType>({} as AppContextType);

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User>(CURRENT_USER);
  const [products, setProducts] = useState<Product[]>(MOCK_PRODUCTS);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [filters, setFilters] = useState<Filters>(defaultFilters);

  useEffect(() => {
    AsyncStorage.getItem('app_user').then((data) => {
      if (data) setUser(JSON.parse(data));
    });
    AsyncStorage.getItem('app_products').then((data) => {
      if (data) setProducts(JSON.parse(data));
    });
    AsyncStorage.getItem('app_favorites').then((data) => {
      if (data) setFavorites(JSON.parse(data));
    });
  }, []);

  useEffect(() => {
    AsyncStorage.setItem('app_user', JSON.stringify(user));
  }, [user]);
  useEffect(() => {
    AsyncStorage.setItem('app_products', JSON.stringify(products));
  }, [products]);
  useEffect(() => {
    AsyncStorage.setItem('app_favorites', JSON.stringify(favorites));
  }, [favorites]);

  const addProduct = useCallback(
    (productData: Omit<Product, 'id' | 'sellerId' | 'sellerName' | 'sellerPhone' | 'sellerWhatsapp' | 'sellerType' | 'sellerCity' | 'sellerRating' | 'status' | 'createdAt'>) => {
      const newProduct: Product = {
        ...productData,
        id: `prod-${Date.now()}`,
        sellerId: user.id,
        sellerName: user.name,
        sellerPhone: user.phone,
        sellerWhatsapp: user.whatsapp,
        sellerType: user.type,
        sellerCity: user.city,
        sellerRating: user.rating,
        status: 'active',
        createdAt: Date.now(),
      };
      setProducts((prev) => [newProduct, ...prev]);
    },
    [user]
  );

  const updateProductStatus = useCallback((productId: string, status: ListingStatus) => {
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, status } : p))
    );
  }, []);

  const deleteProduct = useCallback((productId: string) => {
    setProducts((prev) => prev.filter((p) => p.id !== productId));
  }, []);

  const toggleFavorite = useCallback((productId: string) => {
    setFavorites((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  }, []);

  const isFavorite = useCallback(
    (productId: string) => favorites.includes(productId),
    [favorites]
  );

  const getFilteredProducts = useCallback(() => {
    return products.filter((p) => {
      if (p.status !== 'active') return false;
      if (p.state !== user.state) return false;
      if (filters.brand && p.brand !== filters.brand) return false;
      if (filters.ram && p.ram !== filters.ram) return false;
      if (filters.storage && p.storage !== filters.storage) return false;
      if (filters.condition && p.condition !== filters.condition) return false;
      if (filters.search) {
        const searchLower = filters.search.toLowerCase();
        return (
          p.brand.toLowerCase().includes(searchLower) ||
          p.model.toLowerCase().includes(searchLower) ||
          p.description.toLowerCase().includes(searchLower)
        );
      }
      return true;
    });
  }, [products, filters, user.state]);

  const getMyListings = useCallback(() => {
    return products.filter((p) => p.sellerId === user.id);
  }, [products, user.id]);

  const getFavoriteProducts = useCallback(() => {
    return products.filter((p) => favorites.includes(p.id) && p.status === 'active');
  }, [products, favorites]);

  const getProductById = useCallback(
    (productId: string) => products.find((p) => p.id === productId),
    [products]
  );

  return (
    <AppContext.Provider
      value={{
        user,
        setUser,
        products,
        favorites,
        filters,
        setFilters,
        addProduct,
        updateProductStatus,
        deleteProduct,
        toggleFavorite,
        isFavorite,
        getFilteredProducts,
        getMyListings,
        getFavoriteProducts,
        getProductById,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
}
