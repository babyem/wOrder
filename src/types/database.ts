export interface Database {
  public: {
    Tables: {
      locations: {
        Row: Location
        Insert: Omit<Location, 'id' | 'created_at'>
        Update: Partial<Omit<Location, 'id' | 'created_at'>>
      }
      employees: {
        Row: Employee
        Insert: Omit<Employee, 'id' | 'created_at'>
        Update: Partial<Omit<Employee, 'id' | 'created_at'>>
      }
      products: {
        Row: Product
        Insert: Omit<Product, 'id' | 'created_at' | 'chefsculinar_id' | 'chefsculinar_unit' | 'chefsculinar_unit_qty' | 'tingstad_id' | 'tingstad_unit' | 'tingstad_unit_qty' | 'tingstad_alt_id'> & { chefsculinar_id?: string | null; chefsculinar_unit?: string | null; chefsculinar_unit_qty?: number | null; tingstad_id?: string | null; tingstad_unit?: string | null; tingstad_unit_qty?: number | null; tingstad_alt_id?: string | null }
        Update: Partial<Omit<Product, 'id' | 'created_at'>>
      }
      orders: {
        Row: Order
        Insert: Omit<Order, 'id' | 'created_at'>
        Update: Partial<Omit<Order, 'id' | 'created_at'>>
      }
      order_items: {
        Row: OrderItem
        Insert: Omit<OrderItem, 'id'>
        Update: Partial<Omit<OrderItem, 'id'>>
      }
    }
  }
}

export interface Location {
  id: string
  name: string
  created_at: string
  chefsculinar_customer_id: string | null
  sort_order: number
  /** AI-förslaget "Att beställa i dag" på personalsidan (migration 054) */
  ai_suggestions: boolean
}

export interface Employee {
  id: string
  name: string
  location_id: string | null
  active: boolean
  created_at: string
}

export interface EmployeeWithLocations extends Employee {
  employee_locations: { location_id: string; location: Pick<Location, 'name'> | null }[]
}

export interface Product {
  id: string
  name: string
  vendor_name: string | null
  image_url: string | null
  category: string
  vendor: string
  unit: string
  active: boolean
  sort_order: number
  created_at: string
  chefsculinar_id: string | null
  chefsculinar_unit: string | null
  chefsculinar_unit_qty: number | null
  tingstad_id: string | null
  tingstad_unit: string | null
  tingstad_unit_qty: number | null
  tingstad_alt_id: string | null
}

export interface Order {
  id: string
  location_id: string
  employee_id: string
  // 'stopped' = backoffice har stoppat ordern (ingen beställning) utan att ta bort den
  status: 'pending' | 'done' | 'stopped'
  note: string | null
  admin_note: string | null
  created_at: string
  completed_at: string | null
  deleted_at?: string | null
  done_vendors?: string[] | null
  is_merged?: boolean
  // Satt när personalen meddelat "ingen beställning" från en leverantör — ordern har inga items
  no_order_vendor?: string | null
}

export interface OrderItem {
  id: string
  order_id: string
  product_id: string
  quantity: number
  vendor_override: string | null
  unit_override: string | null
  notify_excluded: boolean
  // Antalet backoffice tryckt "Stämmer" på i varningen "Ovanligt antal" (migration 041)
  qty_confirmed?: number | null
}

export interface OrderWithDetails extends Order {
  location: Location | null
  employee: Employee | null
  items: (OrderItem & { product: Product | null })[]
}
