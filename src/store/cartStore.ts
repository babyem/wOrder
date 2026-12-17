import { create } from 'zustand'
import type { CartItem, Product } from '../types'

/** Varorna AI-förslaget har lagt i korgen. Gäller en butik och en dag. */
export interface CartSuggestion {
  locationId: string
  /** 'YYYY-MM-DD' */
  day: string
  ids: string[]
}

interface CartStore {
  items: CartItem[]
  /** null när förslaget inte har lagt något i korgen. Nollas när korgen töms. */
  suggestion: CartSuggestion | null
  setSuggestion: (suggestion: CartSuggestion | null) => void
  addItem: (product: Product) => void
  removeItem: (productId: string) => void
  updateQuantity: (productId: string, quantity: number) => void
  /** Sätter antal för en produkt, lägger till den om den saknas */
  setItem: (product: Product, quantity: number) => void
  clearCart: () => void
  totalItems: () => number
}

export const useCartStore = create<CartStore>((set, get) => ({
  items: [],
  suggestion: null,

  setSuggestion: suggestion => set({ suggestion: suggestion?.ids.length ? suggestion : null }),

  addItem: (product) => {
    const existing = get().items.find(i => i.product_id === product.id)
    if (existing) {
      set(state => ({
        items: state.items.map(i =>
          i.product_id === product.id
            ? { ...i, quantity: i.quantity + 1 }
            : i
        ),
      }))
    } else {
      set(state => ({
        items: [...state.items, { product_id: product.id, product, quantity: 1 }],
      }))
    }
  },

  removeItem: (productId) => {
    set(state => {
      const items = state.items.filter(i => i.product_id !== productId)
      return items.length ? { items } : { items, suggestion: null }
    })
  },

  updateQuantity: (productId, quantity) => {
    if (quantity <= 0) {
      get().removeItem(productId)
      return
    }
    set(state => ({
      items: state.items.map(i =>
        i.product_id === productId ? { ...i, quantity } : i
      ),
    }))
  },

  setItem: (product, quantity) => {
    if (quantity <= 0) {
      get().removeItem(product.id)
      return
    }
    const exists = get().items.some(i => i.product_id === product.id)
    set(state => ({
      items: exists
        ? state.items.map(i => i.product_id === product.id ? { ...i, quantity } : i)
        : [...state.items, { product_id: product.id, product, quantity }],
    }))
  },

  clearCart: () => set({ items: [], suggestion: null }),

  totalItems: () => get().items.reduce((sum, i) => sum + i.quantity, 0),
}))
