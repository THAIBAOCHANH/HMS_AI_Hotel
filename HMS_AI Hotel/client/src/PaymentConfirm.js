import React from 'react';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import './HomePage.css';

export default function PaymentConfirm() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const amount = params.get('amount') || '';
  const code = params.get('code') || '';
  const rt = params.get('rt') || '';
  const hid = params.get('hid') || '';
  const ci = params.get('ci') || '';
  const co = params.get('co') || '';
  const ad = params.get('ad') || '';
  const ch = params.get('ch') || '';
  const rn = params.get('rn') || '';
  const navigate = useNavigate();

  return (
    <div className="home-root" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: '#fff', border: '1px solid #e5e5e5', borderRadius: 12, padding: 24, maxWidth: 520, width: '100%', textAlign: 'center', boxShadow: '0 2px 10px rgba(0,0,0,0.06)' }}>
        <h1 style={{ marginTop: 0 }}>Xác Nhận Thanh Toán</h1>
        <p>Vui lòng nhấn nút bên dưới để hoàn tất giao dịch.</p>
        {token && <div style={{ fontSize: 12, opacity: .7, marginBottom: 12 }}>Mã giao dịch: {token}</div>}
        <button className="checkout-btn" onClick={async () => {
          try {
            if (token) {
              const raw = localStorage.getItem('hmsBooking:' + token);
              if (raw) {
                const s = JSON.parse(raw);
                let email = s.userEmail || '';
                if (!email) { try { const u = localStorage.getItem('hmsUser'); if (u) email = JSON.parse(u).email || ''; } catch {} }
                if (email) {
                  await fetch('/api/payments/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, email, checkIn: s.checkIn, checkOut: s.checkOut, method: s.payMethod || 'MOMO', rooms: (s.rooms||[]).map(r=>({ id:r.id, adults:r.adults||1, children:r.children||0, price:r.price })) }) });
                }
              }
            }
          } catch {}
          navigate('/payment/success?token=' + encodeURIComponent(token)
          + (amount ? ('&amount=' + encodeURIComponent(amount)) : '')
          + (code ? ('&code=' + encodeURIComponent(code)) : '')
          + (rt ? ('&rt=' + encodeURIComponent(rt)) : '')
          + (hid ? ('&hid=' + encodeURIComponent(hid)) : '')
          + (rn ? ('&rn=' + encodeURIComponent(rn)) : '')
          + (ci ? ('&ci=' + encodeURIComponent(ci)) : '')
          + (co ? ('&co=' + encodeURIComponent(co)) : '')
          + (ad ? ('&ad=' + encodeURIComponent(ad)) : '')
          + (ch ? ('&ch=' + encodeURIComponent(ch)) : ''))
        }}>THANH TOÁN</button>
        <div style={{ marginTop: 16 }}>
          <Link to="/" className="checkout-inline-toggle">Về Trang Chủ</Link>
        </div>
      </div>
    </div>
  );
}