import { beforeEach, describe, it, expect } from 'vitest'
import { useCartStore } from '../cartStore'
import type { Product } from '../../types'

const product = (id: string) => ({ id, name: id, vendor: 'Kho', unit: 'st' }) as Product
const cart = () => useCartStore.getState()
const suggestion = { locationId: 'woso', day: '2026-12-17', ids: ['a', 'b'] }

describe('förslaget i korgen', () => {
  beforeEach(() => {
    cart().clearCart()
    cart().setItem(product('a'), 2)
    cart().setItem(product('b'), 1)
    cart().setSuggestion(suggestion)
  })

  it('ligger kvar så länge det finns något i korgen', () => {
    cart().removeItem('a')
    expect(cart().suggestion).toEqual(suggestion)
  })

  it('nollas när korgen töms, på en gång eller vara för vara', () => {
    cart().removeItem('a')
    cart().updateQuantity('b', 0)
    expect(cart().suggestion).toBeNull()
    cart().setItem(product('a'), 1)
    cart().setSuggestion(suggestion)
    cart().clearCart()
    expect(cart().suggestion).toBeNull()
  })

  it('är tomt när det inte håller koll på någon vara', () => {
    cart().setSuggestion({ ...suggestion, ids: [] })
    expect(cart().suggestion).toBeNull()
    expect(cart().items).toHaveLength(2)
  })
})
