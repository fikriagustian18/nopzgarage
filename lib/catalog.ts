import { z } from 'zod';

/** Canonical vehicle labels stored on orders, including engine variants. */
export const VEHICLES = [
  'Honda BeAT', 'Honda BeAT Street', 'Honda Genio', 'Honda Scoopy', 'Honda Stylo 160',
  'Honda Vario 110', 'Honda Vario 125', 'Honda Vario 150', 'Honda Vario 160',
  'Honda PCX 150', 'Honda PCX 160', 'Honda ADV 150', 'Honda ADV 160',
  'Honda Supra X 125', 'Honda Revo', 'Honda Blade', 'Honda Sonic 150R', 'Honda CB150R',
  'Honda CBR150R', 'Honda CBR250RR', 'Honda CRF150L', 'Honda Verza', 'Honda Tiger',
  'Yamaha Mio', 'Yamaha Mio M3', 'Yamaha Fino', 'Yamaha Gear 125', 'Yamaha FreeGo',
  'Yamaha Fazzio', 'Yamaha Grand Filano', 'Yamaha Lexi 125', 'Yamaha Lexi 155',
  'Yamaha NMAX 155', 'Yamaha Aerox 155', 'Yamaha XMAX 250', 'Yamaha Jupiter Z',
  'Yamaha MX King 150', 'Yamaha Vixion', 'Yamaha R15', 'Yamaha R25', 'Yamaha MT-15',
  'Yamaha RX-King', 'Yamaha WR155R', 'Suzuki Satria F150', 'Suzuki Nex II',
  'Suzuki Address', 'Suzuki GSX-R150', 'Suzuki Smash', 'Kawasaki Ninja 250',
  'Kawasaki Ninja 150', 'Kawasaki KLX 150', 'Kawasaki W175', 'Vespa Sprint 150',
  'Vespa Primavera 150', 'Vespa LX 125',
];

const SERVICE = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1).max(160),
  price: z.number().int().positive(),
});

export type CatalogService = z.infer<typeof SERVICE>;

/** Marketing-only services without a tariff cannot be invoiced. */
export function readServices(content: unknown): CatalogService[] {
  const result = z.object({ items: z.array(z.unknown()) }).safeParse(content);
  if (!result.success) {
    return [];
  }
  const services = result.data.items.flatMap((item) => {
    const parsed = SERVICE.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  return services.filter((entry) => services.filter((s) => s.id === entry.id).length === 1);
}

interface Part {
  id: string;
  name: string;
  sellPrice: number;
}

interface Line {
  type: 'service' | 'part';
  serviceId?: string;
  sparePartId?: string;
  qty: number;
  price: number;
  name: string;
}

/** Reject stale quotes rather than charging a different price without confirmation. */
export function priceOrder(lines: Line[], parts: Part[], services: CatalogService[]) {
  return lines.map((line) => {
    const part = parts.find((entry) => entry.id === line.sparePartId);
    const service = services.find((entry) => entry.id === line.serviceId);
    const source = line.type === 'part' && part && !line.serviceId
      ? { sparePartId: part.id, name: part.name, price: part.sellPrice }
      : line.type === 'service' && service && !line.sparePartId
        ? { serviceId: service.id, name: service.title, price: service.price }
        : null;
    if (!source || source.price !== line.price || source.name !== line.name) {
      throw new Error('Item atau harga tidak sesuai katalog. Muat ulang dan pilih kembali item.');
    }
    return { ...source, type: line.type, qty: line.qty };
  });
}
