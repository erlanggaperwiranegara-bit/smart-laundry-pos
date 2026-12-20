import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  ImagePlus,
  MapPin,
  Phone,
  Printer,
  RotateCcw,
  Save,
  Store,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { authService } from '@/services/authService';
import { useStore } from '@/contexts/StoreContext';
import { compressImageFile } from '@/utils/imageCompression';
import {
  DEFAULT_RECEIPT_TERMS,
  getBranchCodeByStore,
} from '@/types/laundryPro88';
import type { StoreWithOwnershipInfo } from '@/types/multi-tenant';

interface StoreReceiptBrandingCardProps {
  store: StoreWithOwnershipInfo;
}

export const StoreReceiptBrandingCard: React.FC<StoreReceiptBrandingCardProps> = ({ store }) => {
  const { refreshStores } = useStore();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(store.store_name || '');
  const [address, setAddress] = useState(store.store_address || '');
  const [phone, setPhone] = useState(store.store_phone || '');
  const [ownerWhatsapp, setOwnerWhatsapp] = useState(store.store_owner_whatsapp || '');
  const [openHour, setOpenHour] = useState(store.store_open_hour || '07:00');
  const [closeHour, setCloseHour] = useState(store.store_close_hour || '21:00');
  const [instagramHandle, setInstagramHandle] = useState(
    store.store_instagram_handle || '@laundrypro88'
  );
  const [googleReviewUrl, setGoogleReviewUrl] = useState(store.store_google_review_url || '');
  const [logoUrl, setLogoUrl] = useState<string>(store.store_logo_url || '');
  const [receiptTerms, setReceiptTerms] = useState<string>(
    store.store_receipt_terms || DEFAULT_RECEIPT_TERMS
  );
  const [logoMeta, setLogoMeta] = useState<string>('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(store.store_name || '');
    setAddress(store.store_address || '');
    setPhone(store.store_phone || '');
    setOwnerWhatsapp(store.store_owner_whatsapp || '');
    setOpenHour(store.store_open_hour || '07:00');
    setCloseHour(store.store_close_hour || '21:00');
    setInstagramHandle(store.store_instagram_handle || '@laundrypro88');
    setGoogleReviewUrl(store.store_google_review_url || '');
    setLogoUrl(store.store_logo_url || '');
    setReceiptTerms(store.store_receipt_terms || DEFAULT_RECEIPT_TERMS);
    setLogoMeta('');
  }, [
    store.store_id,
    store.store_name,
    store.store_address,
    store.store_phone,
    store.store_owner_whatsapp,
    store.store_open_hour,
    store.store_close_hour,
    store.store_instagram_handle,
    store.store_google_review_url,
    store.store_logo_url,
    store.store_receipt_terms,
  ]);

  const branchCode = getBranchCodeByStore(store.store_id, name);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('File harus berupa gambar (PNG, JPG, WebP, atau SVG).');
      return;
    }

    try {
      const compressed = await compressImageFile(file, {
        maxSizeKB: 120,
        maxWidth: 480,
        maxHeight: 240,
        mimeType: file.type === 'image/png' ? 'image/png' : 'image/jpeg',
      });
      setLogoUrl(compressed.dataUrl);
      setLogoMeta(`Terkompresi: ${compressed.originalSizeKB}KB → ${compressed.compressedSizeKB}KB`);
      toast.success(`Logo berhasil dimuat (${compressed.compressedSizeKB}KB). Klik Simpan untuk menerapkan.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memproses gambar logo');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Nama cabang wajib diisi.');
      return;
    }

    setSaving(true);
    try {
      await authService.updateStoreSettingsFull(store.store_id, {
        name: name.trim(),
        address: address.trim() || null,
        phone: phone.trim() || null,
        owner_whatsapp: ownerWhatsapp.trim() || null,
        open_hour: openHour.trim() || '07:00',
        close_hour: closeHour.trim() || '21:00',
        instagram_handle: instagramHandle.trim() || '@laundrypro88',
        google_review_url: googleReviewUrl.trim() || null,
        logo_url: logoUrl.trim() || null,
        receipt_terms: receiptTerms.trim() || DEFAULT_RECEIPT_TERMS,
      });
      await refreshStores();
      toast.success(`Pengaturan toko & nota untuk ${name.trim()} berhasil disimpan!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan toko');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Editable Store Profile & Receipt Settings */}
      <Card className="lg:col-span-7 border-slate-200 shadow-sm">
        <CardHeader className="pb-4 border-b bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-lg font-extrabold flex items-center gap-2 text-slate-900">
                <Store className="h-5 w-5 text-blue-600" />
                Pengaturan Toko & Cetak Nota
              </CardTitle>
              <CardDescription>
                Data ini otomatis tampil di struk thermal & nota pelanggan cabang {name}.
              </CardDescription>
            </div>
            <Badge className="bg-blue-600 text-white font-mono text-xs px-2.5 py-1">
              {branchCode}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="pt-5">
          <form onSubmit={handleSave} className="space-y-5">
            {/* Logo Upload */}
            <div className="space-y-2">
              <Label className="text-sm font-bold text-slate-800">Logo Laundry Cabang</Label>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 rounded-xl border bg-slate-50 p-4">
                <div className="h-20 w-44 rounded-lg border bg-white flex items-center justify-center overflow-hidden p-2 shrink-0">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt={`Logo ${name}`}
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-slate-400 font-medium">Belum ada logo</span>
                  )}
                </div>

                <div className="flex-1 space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleLogoUpload}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-11 font-bold"
                    >
                      <ImagePlus className="h-4 w-4 mr-1.5" />
                      Upload / Ganti Logo
                    </Button>
                    {logoUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setLogoUrl('');
                          setLogoMeta('');
                        }}
                        className="h-11 text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="h-4 w-4 mr-1" />
                        Hapus Logo
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    Format PNG/JPG/SVG. Otomatis dikompresi agar cepat dicetak di printer thermal.
                  </p>
                  {logoMeta && (
                    <p className="text-xs font-semibold text-emerald-700">{logoMeta}</p>
                  )}
                </div>
              </div>
            </div>

            {/* Store Name */}
            <div className="space-y-1.5">
              <Label htmlFor="branch-name" className="text-sm font-bold text-slate-800">
                Nama Cabang / Outlet *
              </Label>
              <Input
                id="branch-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Laundry Pro 88 - Pekayon"
                className="h-12 text-base font-semibold"
                required
              />
            </div>

            {/* WhatsApp Number & Owner WA Report Number */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <Label
                  htmlFor="branch-phone"
                  className="text-sm font-bold text-slate-800 flex items-center gap-1.5"
                >
                  <Phone className="h-4 w-4 text-emerald-600" />
                  Nomor WhatsApp Cabang *
                </Label>
                <Input
                  id="branch-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Contoh: 081288010001"
                  className="h-12 text-base"
                />
                <p className="text-[11px] text-slate-500">Ditampilkan di struk nota pelanggan.</p>
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="owner-wa-phone"
                  className="text-sm font-bold text-slate-800 flex items-center gap-1.5"
                >
                  <Phone className="h-4 w-4 text-blue-600" />
                  Nomor WhatsApp Owner (Penerima Laporan)
                </Label>
                <Input
                  id="owner-wa-phone"
                  value={ownerWhatsapp}
                  onChange={(e) => setOwnerWhatsapp(e.target.value)}
                  placeholder="Contoh: 081288000001"
                  className="h-12 text-base"
                />
                <p className="text-[11px] text-slate-500">
                  Tujuan otomatis Kirim Rekap Tutup Shift & Rekap Gudang.
                </p>
              </div>
            </div>

            {/* Full Address */}
            <div className="space-y-1.5">
              <Label
                htmlFor="branch-address"
                className="text-sm font-bold text-slate-800 flex items-center gap-1.5"
              >
                <MapPin className="h-4 w-4 text-blue-600" />
                Alamat Lengkap Cabang *
              </Label>
              <Textarea
                id="branch-address"
                rows={2}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Jl. Raya Pekayon No. 88, Bekasi Selatan"
                className="text-sm"
              />
            </div>

            {/* Operational Hours, Instagram, & Google Review URL */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="branch-open-hour" className="text-sm font-bold text-slate-800">
                  Jam Buka (WIB)
                </Label>
                <Input
                  id="branch-open-hour"
                  value={openHour}
                  onChange={(e) => setOpenHour(e.target.value)}
                  placeholder="07:00"
                  className="h-11 text-sm font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-close-hour" className="text-sm font-bold text-slate-800">
                  Jam Tutup (WIB)
                </Label>
                <Input
                  id="branch-close-hour"
                  value={closeHour}
                  onChange={(e) => setCloseHour(e.target.value)}
                  placeholder="21:00"
                  className="h-11 text-sm font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-instagram" className="text-sm font-bold text-slate-800">
                  Instagram Cabang
                </Label>
                <Input
                  id="branch-instagram"
                  value={instagramHandle}
                  onChange={(e) => setInstagramHandle(e.target.value)}
                  placeholder="@laundrypro88"
                  className="h-11 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="branch-google-review" className="text-sm font-bold text-slate-800">
                Link Ulasan Google Maps (Opsional)
              </Label>
              <Input
                id="branch-google-review"
                type="url"
                value={googleReviewUrl}
                onChange={(e) => setGoogleReviewUrl(e.target.value)}
                placeholder="https://g.page/r/... (kosongkan jika belum ada)"
                className="h-11 text-sm"
              />
              <p className="text-[11px] text-slate-500">
                Jika diisi, otomatis tampil di pesan WA &ldquo;Siap Diambil&rdquo;. Jika kosong, baris ajakan ulasan disembunyikan otomatis.
              </p>
            </div>

            {/* Terms & Conditions */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label
                  htmlFor="branch-terms"
                  className="text-sm font-bold text-slate-800 flex items-center gap-1.5"
                >
                  <FileText className="h-4 w-4 text-amber-600" />
                  Syarat & Ketentuan Nota (Klaim, Batas Ambil, Garansi)
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setReceiptTerms(DEFAULT_RECEIPT_TERMS)}
                  className="h-8 text-xs text-slate-600"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1" />
                  Default
                </Button>
              </div>
              <Textarea
                id="branch-terms"
                rows={5}
                value={receiptTerms}
                onChange={(e) => setReceiptTerms(e.target.value)}
                placeholder="Masukkan syarat & ketentuan yang akan dicetak di bawah struk..."
                className="text-sm leading-relaxed"
              />
            </div>

            <div className="pt-2 flex justify-end">
              <Button
                type="submit"
                disabled={saving}
                className="h-12 px-6 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm rounded-xl"
              >
                <Save className="h-4 w-4 mr-2" />
                {saving ? 'Menyimpan...' : `Simpan Pengaturan Cabang ${branchCode}`}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Right: Live Thermal Receipt Preview */}
      <Card className="lg:col-span-5 border-slate-200 shadow-sm">
        <CardHeader className="pb-3 border-b bg-slate-50/70">
          <CardTitle className="text-base font-extrabold flex items-center gap-2 text-slate-900">
            <Printer className="h-4 w-4 text-blue-600" />
            Pratinjau Struk Thermal (Live)
          </CardTitle>
          <CardDescription>
            Tampilan otomatis menyesuaikan cabang tempat transaksi dibuat.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-5 flex justify-center bg-slate-100/70 rounded-b-xl">
          <div className="w-[270px] bg-white border border-slate-300 shadow-md p-4 font-mono text-[11px] text-slate-900 space-y-1.5">
            {logoUrl && (
              <div className="flex justify-center pb-1">
                <img
                  src={logoUrl}
                  alt="Preview Logo"
                  className="max-h-14 max-w-[170px] object-contain"
                />
              </div>
            )}
            <div className="text-center font-bold text-xs">{name || 'Nama Cabang'}</div>
            <div className="text-center text-[10px] text-slate-600">
              {address || 'Alamat cabang belum diisi'}
            </div>
            <div className="text-center text-[10px] text-slate-700">
              WA: {phone || '-'} | {openHour.replace(':', '.')}-{closeHour.replace(':', '.')}
            </div>
            <div className="border-t border-dashed border-slate-400 my-1.5" />
            <div className="text-center text-lg font-black tracking-wider">{branchCode}-099</div>
            <div className="text-[10px]">
              Pelanggan: <b>Ibu Sari (..4821)</b>
            </div>
            <div className="border-t border-dashed border-slate-400 my-1.5" />
            <div className="flex justify-between">
              <span>Cuci Reguler 7 kg</span>
              <span>Rp 49.000</span>
            </div>
            <div className="border-t border-dashed border-slate-400 my-1.5" />
            <div className="flex justify-between font-bold text-xs">
              <span>TOTAL</span>
              <span>Rp 49.000</span>
            </div>
            <div className="flex justify-between">
              <span>Status</span>
              <span className="font-bold">LUNAS (QRIS)</span>
            </div>
            <div className="border-t border-dashed border-slate-400 my-1.5" />
            <div className="text-[10px] whitespace-pre-line leading-snug text-slate-700">
              {receiptTerms || DEFAULT_RECEIPT_TERMS}
            </div>
            <div className="text-center text-[10px] font-bold pt-1.5">
              Terima Kasih - Laundry Pro 88
            </div>
            <div className="text-center text-[10px] text-slate-600">
              IG: {instagramHandle || '@laundrypro88'}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
