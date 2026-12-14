import { useQuery } from '@tanstack/react-query'
import { schemaSupabase } from './schemaClient'

export interface SchemaRestaurant {
  id: string
  name: string
}

/** Alla restauranger i Schema-appen, även de utan pass i dag (bara läsning). */
export function useSchemaRestaurants() {
  return useQuery({
    queryKey: ['schema-restaurants'],
    enabled: schemaSupabase !== null,
    queryFn: async (): Promise<SchemaRestaurant[]> => {
      const { data, error } = await schemaSupabase!.from('restaurants').select('id, name').order('sort_order')
      if (error) throw error
      return data ?? []
    },
    staleTime: 60 * 60_000,
  })
}
