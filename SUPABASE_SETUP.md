# Supabase Kurulum Rehberi (101MAT-K)

Uygulama Supabase bağlanmadan da tarayıcıda (`Local mode`) tüm yeni özelliklerle çalışır. Arkadaş grubunuz arasında canlı senkronizasyon ve bulut veritabanı için aşağıdaki adımları istediğiniz zaman (bir kez, yaklaşık 3 dakika) tamamlayabilirsiniz.

---

## 1. Ücretsiz Supabase Projesi Oluşturun
1. [supabase.com](https://supabase.com) adresinden ücretsiz hesap açın (GitHub ile giriş yapabilirsiniz).
2. **New project** butonuna tıklayın.
3. Proje adı olarak örn. `101mat-k` yazın, güçlü bir veritabanı şifresi belirleyin.
4. **Region** olarak Türkiye'ye en yakın bölgeyi seçin (**Frankfurt / `eu-central-1`** önerilir).
5. **Create new project** deyin ve projenin hazırlanmasını (yaklaşık 1 dakika) bekleyin.

---

## 2. Veritabanı Şemasını Çalıştırın (`schema.sql`)
1. Supabase panelinde sol menüden **SQL Editor** -> **New query** açın.
2. Bu repodaki [`supabase/schema.sql`](./supabase/schema.sql) dosyasının tüm içeriğini kopyalayıp yapıştırın.
3. **Çalıştırmadan önce** dosyanın üst kısmındaki şu satırda `'1234'` yerine kendi gizli **Masa PIN** kodunuzu yazın:
   ```sql
   insert into public.app_config (key, value)
   values ('pin_hash', extensions.crypt('1234', extensions.gen_salt('bf')))
   on conflict (key) do nothing;
   ```
   *(Örn. `'4829'` veya `'bizimmasa'`. Bu PIN sadece yazma/düzenleme/silme işlemleri için istenecektir; herkes linki açıp salt okunur canlı skorları görebilir.)*
4. **Run** butonuna tıklayın. `Success. No rows returned` mesajını görmelisiniz.

Bu script otomatik olarak şunları kurar:
- `seasons`, `games`, `paylog` tabloları ve `idx_one_active_game_per_season` kısıtı
- Hash'lenmiş Masa PIN'i (`app_config` — dışarıdan okunamaz) ve RLS güvenlik politikaları
- **Realtime** canlı güncelleme yayını (`supabase_realtime`)
- Veritabanı boşsa ilk `Season 1` ve boş `Game-1` kaydı

---

## 3. Project URL ve Anon Key Bilgilerini Alın
1. Supabase panelinde **Project Settings** -> **API** (veya üstteki **Connect** -> **API Keys**) bölümüne gidin.
2. İki değeri kopyalayın:
   - **Project URL** (`https://xxxxxxxxxxxx.supabase.co`)
   - **anon public key** (`eyJhbGci...` veya `sb_publishable_...` şeklinde)

> ⚠️ **Güvenlik notu:** `service_role` / `secret` anahtarını **asla** frontend'e veya GitHub'a koymayın. Yalnızca **anon / publishable** anahtarını kullanın; yazma güvenliği `schema.sql` içindeki Masa PIN + RLS politikalarıyla sağlanır.

---

## 4. Uygulamayı Supabase'e Bağlayın

### Seçenek A (Önerilen — Tüm arkadaş grubu için hazır)
[`js/config.js`](./js/config.js) dosyasını açıp bilgilerinizi yapıştırın ve GitHub'a push edin:
```js
window.APP_CONFIG = {
  SUPABASE_URL: "https://xxxxxxxxxxxx.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGci...",
};
```
Böylece siteyi açan herkes hiçbir ayar yapmadan doğrudan ortak canlı veritabanına bağlanır.

### Seçenek B (Sadece kendi cihazınızdan test / override)
Uygulama içinden **Settings -> Cloud Database (Supabase)** panelini açın, **Project URL** ve **Anon Key** alanlarını doldurup **Save & connect** butonuna tıklayın.

---

## 5. PIN Kilidini Açın ve Eski Verileri Aktarın
1. Sağ üstteki **Locked (PIN)** rozetine tıklayın ve 2. adımda belirlediğiniz Masa PIN'ini girin. (PIN o cihazda hatırlanır; bir daha sormanıza gerek kalmaz.)
2. Eğer o cihazda daha önce eski sürümden kalma `localStorage` (`game-data`) verisi varsa, **Settings -> Cloud Database** içinde **Legacy data detected** uyarısı çıkar:
   - Mevcut seri skorunu başlangıç puanı (`baseline`) olarak aktarmayı,
   - Mevcut oyunu aktif veya arşivlenmiş olarak eklemeyi,
   - Paycheck geçmişini (mükerrer kayıt oluşturmadan) taşımayı
   seçip tek tıkla aktarabilirsiniz.

---

## Masa PIN'ini Sonradan Değiştirme
Supabase **SQL Editor** içinde tek satır çalıştırmanız yeterli:
```sql
update public.app_config
set value = extensions.crypt('YENI_PIN', extensions.gen_salt('bf'))
where key = 'pin_hash';
```

## Ücretsiz Katman Notu (Inactivity Pause)
Supabase ücretsiz projeleri **7 gün boyunca hiç aktivite olmazsa** otomatik uyku moduna (paused) alabilir. Tekrar kullanacağınız zaman Supabase panelinden tek tıkla **Restore project** diyerek verileriniz hiç kaybolmadan uyandırabilirsiniz.
