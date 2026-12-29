import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../integrations/supabase/client';
import { fetchCatalogMarkup, NO_MARKUP, shownPrice, type CatalogMarkup } from '../../core/services/catalogMarkup';
import { publicCustomerService, CustomerRegistrationPayload } from '../../core/services/publicCustomerService';
import { MAX_CART_BRANCHES, PublicCartItem, PublicStoreContext } from '../../modules/public/store/PublicStoreContext';

const STORAGE_CART_KEY = 'publicCartV1';
const STORAGE_PENDING_CUSTOMER_KEY = 'pendingCustomerRegistration';

function hasSameCartScope(left: Pick<PublicCartItem, 'merchant_id' | 'branch_id'>, right: Pick<PublicCartItem, 'merchant_id' | 'branch_id'>) {
  return left.merchant_id === right.merchant_id && left.branch_id === right.branch_id;
}

function cartBranchKeys(items: PublicCartItem[]) {
  return Array.from(new Set(items.map((item) => `${item.merchant_id}:${item.branch_id}`)));
}

function normalizeCart(items: PublicCartItem[]) {
  const allowed = new Set(cartBranchKeys(items).slice(0, MAX_CART_BRANCHES));
  return items.filter((item) => allowed.has(`${item.merchant_id}:${item.branch_id}`));
}

function readStoredCart() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_CART_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeCart(parsed as PublicCartItem[]) : [];
  } catch {
    return [];
  }
}

function writeStoredCart(items: PublicCartItem[]) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_CART_KEY, JSON.stringify(items));
}

function readPendingRegistration() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_PENDING_CUSTOMER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writePendingRegistration(payload: Omit<CustomerRegistrationPayload, 'password'>) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_PENDING_CUSTOMER_KEY, JSON.stringify(payload));
}

function clearPendingRegistration() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_PENDING_CUSTOMER_KEY);
}

function registrationFromUserMetadata(user: any): Omit<CustomerRegistrationPayload, 'password'> | null {
  const metadata = user?.user_metadata ?? {};
  // Google entrega el nombre en full_name (o name); el registro con correo, en full_name.
  const fullName = typeof metadata.full_name === 'string' ? metadata.full_name : typeof metadata.name === 'string' ? metadata.name : '';
  const phone = typeof metadata.phone === 'string' ? metadata.phone : '';
  const email = typeof user?.email === 'string' ? user.email : '';
  if (!fullName && !phone && !email) return null;

  return {
    full_name: fullName,
    email,
    phone,
    address: metadata.primary_address ?? undefined,
  };
}

function randomId() {
  return crypto.randomUUID();
}

function lineTotal(markup: CatalogMarkup, item: PublicCartItem) {
  const base = shownPrice(markup, item.unit_price, item.merchant_id, item.exempt);
  const modifiersTotal = item.modifiers.reduce(
    (sum, modifier) => sum + shownPrice(markup, modifier.price_delta, item.merchant_id, item.exempt, 0) * Math.max(1, modifier.quantity),
    0
  );
  return (base + modifiersTotal) * item.quantity;
}

export function PublicStoreProvider({ children }: { children: ReactNode }) {
  const [sessionUser, setSessionUser] = useState<any>(null);
  const [profile, setProfile] = useState<any>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(() => readPendingRegistration()?.email ?? null);
  const [cartItems, setCartItems] = useState<PublicCartItem[]>(() => readStoredCart());
  const [markup, setMarkup] = useState<CatalogMarkup>(NO_MARKUP);

  useEffect(() => {
    void fetchCatalogMarkup().then(setMarkup);
  }, []);

  const hydrateProfile = useCallback(async (userId: string) => {
    const result = await publicCustomerService.fetchProfileLite(userId);
    if (result.error) {
      setProfile(null);
      return;
    }
    setProfile(result.data);
  }, []);

  const reloadPublicSession = useCallback(async () => {
    setIsAuthLoading(true);
    const {
      data: { session },
    } = await supabase.auth.getSession();

    const currentUser = session?.user ?? null;
    setSessionUser(currentUser);

    if (!currentUser) {
      setProfile(null);
      setIsAuthLoading(false);
      return;
    }

    await publicCustomerService.recordGoogleTermsAcceptance(currentUser);

    const pending = readPendingRegistration() ?? registrationFromUserMetadata(currentUser);
    if (pending && (!pending.email || pending.email === currentUser.email)) {
      const ensureResult = await publicCustomerService.ensureCustomerAccount(currentUser.id, pending);
      if (!ensureResult.error) {
        clearPendingRegistration();
        setPendingVerificationEmail(null);
      }
    }

    await hydrateProfile(currentUser.id);
    setIsAuthLoading(false);
  }, [hydrateProfile]);

  useEffect(() => {
    reloadPublicSession();

    const { data: listener } = supabase.auth.onAuthStateChange(() => {
      reloadPublicSession();
    });

    return () => listener.subscription?.unsubscribe();
  }, [reloadPublicSession]);

  useEffect(() => {
    writeStoredCart(cartItems);
  }, [cartItems]);

  const signInCustomer = useCallback(
    async (email: string, password: string) => {
      const result = await publicCustomerService.signInCustomer(email, password);
      if (!result.error) {
        await reloadPublicSession();
      }
      return result;
    },
    [reloadPublicSession]
  );

  const signUpCustomer = useCallback(
    async (payload: CustomerRegistrationPayload) => {
      const result = await publicCustomerService.signUpCustomer(payload);
      if (result.error) {
        return result;
      }

      writePendingRegistration({
        full_name: payload.full_name,
        email: payload.email,
        phone: payload.phone,
        address: payload.address,
      });
      setPendingVerificationEmail(payload.email);

      if (result.data.user && result.data.session) {
        await publicCustomerService.ensureCustomerAccount(result.data.user.id, {
          full_name: payload.full_name,
          email: payload.email,
          phone: payload.phone,
          address: payload.address,
        });
        clearPendingRegistration();
        setPendingVerificationEmail(null);
      }

      await reloadPublicSession();
      return result;
    },
    [reloadPublicSession]
  );

  const signOutCustomer = useCallback(async () => {
    const { error } = await publicCustomerService.signOutCustomer();
    await reloadPublicSession();
    return { error };
  }, [reloadPublicSession]);

  const resendVerification = useCallback(async (email: string) => {
    return publicCustomerService.resendSignupVerification(email);
  }, []);

  const addItem = useCallback((item: Omit<PublicCartItem, 'id'>): boolean => {
    const isNewBranch = (items: PublicCartItem[]) => !items.some((entry) => hasSameCartScope(entry, item));
    const currentSnapshot = normalizeCart(cartItems);

    if (isNewBranch(currentSnapshot) && cartBranchKeys(currentSnapshot).length >= MAX_CART_BRANCHES) {
      window.alert(`Un pedido puede juntar productos de hasta ${MAX_CART_BRANCHES} locales. Paga este pedido o quita productos de otro local para agregar este.`);
      return false;
    }

    setCartItems((current) => {
      const normalizedCurrent = normalizeCart(current);

      if (isNewBranch(normalizedCurrent) && cartBranchKeys(normalizedCurrent).length >= MAX_CART_BRANCHES) {
        return normalizedCurrent;
      }

      const itemKey = JSON.stringify({
        product_id: item.product_id,
        branch_id: item.branch_id,
        notes: item.notes,
        modifiers: item.modifiers.map((modifier) => `${modifier.option_id}:${modifier.quantity}`).sort(),
      });
      const existingIndex = normalizedCurrent.findIndex((entry) => {
        const entryKey = JSON.stringify({
          product_id: entry.product_id,
          branch_id: entry.branch_id,
          notes: entry.notes,
          modifiers: entry.modifiers.map((modifier) => `${modifier.option_id}:${modifier.quantity}`).sort(),
        });
        return entryKey === itemKey;
      });

      if (existingIndex >= 0) {
        return normalizedCurrent.map((entry, index) => (index === existingIndex ? { ...entry, quantity: entry.quantity + item.quantity } : entry));
      }

      return [...normalizedCurrent, { ...item, id: randomId() }];
    });
    return true;
  }, [cartItems]);

  const updateItemQuantity = useCallback((itemId: string, quantity: number) => {
    setCartItems((current) =>
      current
        .map((item) => (item.id === itemId ? { ...item, quantity: Math.max(1, quantity) } : item))
        .filter((item) => item.quantity > 0)
    );
  }, []);

  const updateItemNotes = useCallback((itemId: string, notes: string) => {
    setCartItems((current) => current.map((item) => (item.id === itemId ? { ...item, notes } : item)));
  }, []);

  const removeItem = useCallback((itemId: string) => {
    setCartItems((current) => current.filter((item) => item.id !== itemId));
  }, []);

  const clearCart = useCallback(() => {
    setCartItems([]);
  }, []);

  const value = useMemo(
    () => ({
      sessionUser,
      profile,
      isAuthLoading,
      pendingVerificationEmail,
      cartItems,
      cartCount: cartItems.reduce((sum, item) => sum + item.quantity, 0),
      cartSubtotal: cartItems.reduce((sum, item) => sum + lineTotal(markup, item), 0),
      markup,
      cartLineTotal: (item: PublicCartItem) => lineTotal(markup, item),
      signInCustomer,
      signUpCustomer,
      signOutCustomer,
      resendVerification,
      reloadPublicSession,
      addItem,
      updateItemQuantity,
      updateItemNotes,
      removeItem,
      clearCart,
    }),
    [
      addItem,
      cartItems,
      clearCart,
      isAuthLoading,
      markup,
      pendingVerificationEmail,
      profile,
      reloadPublicSession,
      removeItem,
      resendVerification,
      sessionUser,
      signInCustomer,
      signOutCustomer,
      signUpCustomer,
      updateItemNotes,
      updateItemQuantity,
    ]
  );

  return <PublicStoreContext.Provider value={value}>{children}</PublicStoreContext.Provider>;
}
