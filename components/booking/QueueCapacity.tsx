'use client';

import { useEffect, useState } from 'react';

import { getCapacity, saveCapacity } from '@/lib/actions/capacity';
import { Button } from '@/components/ui/Button';

interface QueueCapacityProps {
  arrival?: string;
  editable?: boolean;
  showToday?: boolean;
}

/** Show availability for the selected WIB date, or today's admin controls. */
export function QueueCapacity({ arrival, editable = false, showToday = false }: QueueCapacityProps) {
  const day = arrival?.slice(0, 10);
  const [capacity, setCapacity] = useState<Awaited<ReturnType<typeof getCapacity>>>();
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editable && !showToday && !day) {
      return;
    }
    let active = true;
    async function refresh() {
      try {
        const result = await getCapacity(day);
        if (active) {
          setCapacity(result);
        }
      } catch {
        if (active) {
          setCapacity(null);
        }
      }
    }
    void refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [day, editable, showToday]);

  async function handleSave(data: FormData) {
    setSaving(true);
    try {
      const limit = Number(data.get('limit'));
      const saved = await saveCapacity(limit);
      setMessage(saved ? 'Kuota tersimpan.' : 'Kuota tidak dapat disimpan.');
      if (saved) {
        setCapacity(await getCapacity());
      }
    } catch {
      setMessage('Gagal memperbarui kuota. Periksa kembali.');
    } finally {
      setSaving(false);
    }
  }

  if (!editable && !showToday && !day) {
    return null;
  }
  const status = capacity === undefined ? 'Memeriksa kuota...' : !capacity
    ? 'Kuota belum dapat diperiksa.'
    : capacity.remaining === 0 && !showToday ? 'Kuota penuh.' : `Tersisa ${capacity.remaining} dari ${capacity.limit} slot.`;
  if (!editable || !capacity) {
    return <span role="status" className="text-xs">WIB ? {status}</span>;
  }
  return (
    <form action={handleSave} className="flex flex-wrap items-center gap-3 rounded-xl border p-4 text-sm">
      <label>Kuota harian
        <input className="ml-2 w-24 rounded border bg-background p-2" name="limit"
          type="number" min="1" required defaultValue={capacity.limit} key={capacity.limit} />
      </label>
      <Button disabled={saving} type="submit">Simpan kuota</Button>
      <span role="status">{message} Hari ini (WIB): {status}</span>
    </form>
  );
}
