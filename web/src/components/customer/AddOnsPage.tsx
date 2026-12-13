import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckSquare, Sparkles } from 'lucide-react';
import { useCustomer } from './CustomerContext';

export const AddOnsPage: React.FC = () => {
  const { draft, updateDraft, navigate, formatPrice } = useCustomer();
  const schedule = draft.schedule;

  const availableAddOns: any[] = useMemo(() => {
    if (!schedule) return [];
    const raw =
      Array.isArray(schedule.supportedAddOns) && schedule.supportedAddOns.length > 0
        ? schedule.supportedAddOns
        : [
            {
              id: 'addon-baggage',
              title: 'Extra Checked Baggage (+15 kg)',
              description: 'Priority luggage tag for oversized bags and extra parcels',
              price: 120,
              perSeat: false,
              category: 'baggage',
            },
            {
              id: 'addon-meal',
              title: 'Highway Refreshment & Water Kit',
              description: 'Pre-packed vegetarian snacks, electrolyte drink & sealed mineral water',
              price: 180,
              perSeat: true,
              category: 'meal',
            },
            {
              id: 'addon-assistance',
              title: 'Senior / Wheelchair Boarding Assistance',
              description: 'Driver & terminal crew alerted for step-free priority boarding',
              price: 0,
              perSeat: false,
              category: 'assistance',
            },
          ];
    return raw.filter((a: any) => a.id !== 'addon-insurance' && a.category !== 'insurance');
  }, [schedule]);

  // Never auto-select paid add-ons — respect explicit opt-in from draft (insurance permanently removed)
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    (draft.selectedAddOnIds || []).filter((id) => id !== 'addon-insurance')
  );
  const [specialInstructions, setSpecialInstructions] = useState(draft.specialInstructions || '');

  if (!schedule) return null;
  const currencyCode = schedule.currency || 'INR';
  const seatCount = Math.max(1, draft.selectedSeats.length);

  const toggle = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const addOnTotal = selectedIds.reduce((sum, id) => {
    const a = availableAddOns.find((x) => x.id === id);
    if (!a) return sum;
    return sum + Number(a.price || 0) * (a.perSeat ? seatCount : 1);
  }, 0);

  const handleContinue = () => {
    updateDraft({
      selectedAddOnIds: selectedIds,
      specialInstructions: specialInstructions.trim(),
    });
    navigate('checkout');
  };

  return (
    <div style={{ maxWidth: 960, margin: '24px auto', padding: '0 20px 60px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <button className="btn-outline" onClick={() => navigate('passengers')}>
          <ArrowLeft size={16} /> Back to Passengers
        </button>
        <div>
          <h2 style={{ margin: 0, fontSize: 22 }}>Add-Ons & Travel Preferences (Optional)</h2>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            Only operator-supported extras are shown. Paid add-ons are never pre-selected.
          </p>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 12, marginBottom: 18 }}>
        {availableAddOns.map((a) => {
          const checked = selectedIds.includes(a.id);
          const itemCost = Number(a.price || 0) * (a.perSeat ? seatCount : 1);
          return (
            <label
              key={a.id}
              className="card"
              style={{
                padding: 16,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 14,
                cursor: 'pointer',
                border: `2px solid ${checked ? '#0f766e' : 'var(--border)'}`,
                background: checked ? '#f0fdfa' : undefined,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(a.id)}
                  style={{ marginTop: 4, width: 18, height: 18 }}
                />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={15} color="#0f766e" /> {a.title}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 3 }}>
                    {a.description}
                  </div>
                </div>
              </div>
              <div style={{ textAlign: 'right', minWidth: 110 }}>
                <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--primary)' }}>
                  {itemCost === 0 ? 'FREE' : formatPrice(itemCost, currencyCode)}
                </div>
                {a.perSeat && itemCost > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {formatPrice(a.price, currencyCode)} × {seatCount} seats
                  </div>
                )}
              </div>
            </label>
          );
        })}
      </div>

      <div className="card" style={{ padding: 18, marginBottom: 20 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: 'block', marginBottom: 6 }}>
          Preferred Pickup Instructions / Special Requests (Optional)
        </label>
        <textarea
          rows={3}
          value={specialInstructions}
          onChange={(e) => setSpecialInstructions(e.target.value)}
          placeholder="e.g., Travelling with elderly parent, call 10 minutes before reaching KPHB stop..."
          style={{ width: '100%', padding: 12, borderRadius: 10, border: '1px solid var(--border)', fontFamily: 'inherit' }}
        />
      </div>

      <div
        className="card"
        style={{
          padding: 18,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <CheckSquare size={18} color="#0f766e" />
          <span style={{ fontSize: 14 }}>
            Selected Add-ons ({selectedIds.length}):{' '}
            <strong>{formatPrice(addOnTotal, currencyCode)}</strong>
          </span>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            className="btn-outline"
            onClick={() => {
              updateDraft({ selectedAddOnIds: [], specialInstructions: '' });
              navigate('checkout');
            }}
          >
            Skip Extras
          </button>
          <button className="btn-primary" onClick={handleContinue}>
            Review Booking Summary <ArrowRight size={16} />
          </button>
        </div>
      </div>
    </div>
  );
};
