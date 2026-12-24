import React, { useMemo, useRef, useState, useEffect } from 'react';
import { Check, ChevronsUpDown, Plus, Search, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import type { WarehouseMasterItem } from '@/types/warehouse';
import { formatQtyNumber, isMasterItemLowStock } from '@/utils/warehouseHelpers';
import { formatRp } from '@/types/laundryPro88';

interface WarehouseItemComboboxProps {
  items: WarehouseMasterItem[];
  value: string; // master_item_id
  onChange: (itemId: string) => void;
  placeholder?: string;
  isOwner?: boolean;
  onQuickAddNew?: () => void;
  showStockBadge?: boolean;
  includeInactive?: boolean;
}

export const WarehouseItemCombobox: React.FC<WarehouseItemComboboxProps> = ({
  items,
  value,
  onChange,
  placeholder = 'Pilih Nama Barang dari Master...',
  isOwner = false,
  onQuickAddNew,
  showStockBadge = true,
  includeInactive = false,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const selectableItems = useMemo(
    () => (includeInactive ? items : items.filter((i) => i.is_active)),
    [items, includeInactive]
  );

  const selectedItem = useMemo(
    () => items.find((i) => i.id === value) || null,
    [items, value]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return selectableItems;
    return selectableItems.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.unit.toLowerCase().includes(q)
    );
  }, [selectableItems, search]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full h-11 rounded-md border border-input bg-white px-3 py-2 text-sm flex items-center justify-between gap-2 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-ring text-left"
      >
        <span className={`truncate ${selectedItem ? 'font-bold text-slate-900' : 'text-muted-foreground'}`}>
          {selectedItem
            ? `${selectedItem.name} (${selectedItem.unit})`
            : placeholder}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {selectedItem && showStockBadge && (
            <Badge
              variant={isMasterItemLowStock(selectedItem) ? 'destructive' : 'secondary'}
              className="text-[10px] font-bold px-1.5"
            >
              Stok: {formatQtyNumber(selectedItem.current_stock)}
            </Badge>
          )}
          <ChevronsUpDown className="h-4 w-4 text-slate-400" />
        </div>
      </button>

      {open && (
        <div className="absolute z-40 mt-1.5 w-full min-w-[260px] rounded-xl border-2 border-slate-200 bg-white shadow-xl overflow-hidden">
          <div className="p-2 border-b bg-slate-50 flex items-center gap-1.5">
            <Search className="h-4 w-4 text-slate-400 shrink-0 ml-1" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama barang / satuan..."
              className="h-9 border-0 bg-transparent shadow-none focus-visible:ring-0 px-1 text-sm"
              autoFocus
            />
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">
                Barang tidak ditemukan di Master Barang aktif.
              </div>
            ) : (
              filtered.map((item) => {
                const isSelected = item.id === value;
                const low = isMasterItemLowStock(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onChange(item.id);
                      setOpen(false);
                      setSearch('');
                    }}
                    className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-blue-50 transition-colors ${
                      isSelected ? 'bg-blue-50/80' : ''
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <Check
                        className={`h-4 w-4 shrink-0 ${
                          isSelected ? 'text-blue-600 opacity-100' : 'opacity-0'
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">{item.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {item.category || 'Bahan Kimia'} • Satuan: <b>{item.unit}</b> • Acuan:{' '}
                          <b>{formatRp(item.unit_price ?? 0)}</b>
                        </p>
                      </div>
                    </div>
                    {showStockBadge && (
                      <Badge
                        variant={low ? 'destructive' : 'outline'}
                        className={`text-[11px] font-bold shrink-0 gap-1 ${
                          low ? '' : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {low && <AlertTriangle className="h-3 w-3" />}
                        {formatQtyNumber(item.current_stock)} {item.unit}
                      </Badge>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {isOwner && onQuickAddNew && (
            <div className="p-2 border-t bg-slate-50">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  onQuickAddNew();
                }}
                className="w-full h-9 text-xs font-extrabold border-blue-300 text-blue-800 bg-white hover:bg-blue-50"
              >
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                + Tambah Barang Baru
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
