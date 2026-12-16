'use client';

import { useId, type ComponentProps } from 'react';
import { VEHICLES } from '@/lib/catalog';
import { Input } from '@/components/ui/Input';

/** Search the same list used by server validation. */
export function VehicleInput(props: ComponentProps<typeof Input>) {
  const listId = useId();
  return (
    <>
      <Input
        {...props}
        aria-label="Merk dan tipe motor"
        placeholder="Cari dan pilih motor"
        autoComplete="off"
        list={listId}
        required
      />
      <datalist id={listId}>
        {VEHICLES.map((vehicle) => <option key={vehicle} value={vehicle} />)}
      </datalist>
    </>
  );
}
