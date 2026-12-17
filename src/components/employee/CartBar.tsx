import { motion, AnimatePresence } from 'framer-motion'
import { ShoppingCart, ChevronUp, Trash2 } from 'lucide-react'
import { useCartStore } from '../../store/cartStore'
import { useStaffText } from '../../store/languageStore'

interface Props {
  onOpen: () => void
}

export default function CartBar({ onOpen }: Props) {
  const t = useStaffText()
  const items = useCartStore(s => s.items)
  const clearCart = useCartStore(s => s.clearCart)
  const total = items.reduce((sum, i) => sum + i.quantity, 0)

  return (
    <AnimatePresence>
      {total > 0 && (
        <motion.div
          initial={{ y: 100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 100, opacity: 0 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          className="fixed bottom-0 left-0 right-0 z-40 px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        >
          <div className="w-full max-w-2xl mx-auto flex items-center gap-3">
            <button
              onClick={clearCart}
              className="shrink-0 w-14 h-14 flex items-center justify-center bg-red-500 text-white rounded-2xl shadow-2xl shadow-red-500/30 hover:bg-red-600 active:scale-95 transition-all"
              title={t.clearCart}
            >
              <Trash2 size={20} />
            </button>
            <button
              onClick={onOpen}
              className="flex-1 flex items-center justify-between bg-indigo-600 text-white px-6 py-4 rounded-2xl shadow-2xl shadow-indigo-500/30 active:scale-[0.98] transition-transform"
            >
            <div className="flex items-center gap-3">
              <div className="relative">
                <ShoppingCart size={22} />
                <span className="absolute -top-2 -right-2 w-5 h-5 bg-white dark:bg-zinc-900 text-indigo-600 dark:text-indigo-400 rounded-full text-xs font-bold flex items-center justify-center">
                  {total}
                </span>
              </div>
              <div className="text-left">
                <p className="font-semibold">{t.viewOrder}</p>
                <p className="text-indigo-200 text-xs">{t.goods(items.length)}</p>
              </div>
            </div>
            <ChevronUp size={20} className="text-indigo-300" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
