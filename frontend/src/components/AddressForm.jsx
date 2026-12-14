import React, { useEffect, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import { STATES, lookupPincode, formatAddress, cleanAddress, normalizePhone } from '../lib/address';

const isPin = (v) => /^[1-9]\d{5}$/.test(v);

const Field = ({ id, label, hint, error, optional, children }) => (
  <div className="space-y-1.5 min-w-0">
    <label htmlFor={`addr-${id}`} className="block text-xs font-bold text-[#4A0404]">
      {label}{optional ? <span className="font-normal opacity-70"> (optional)</span> : <span className="text-[#DA3A36]"> *</span>}
    </label>
    {children}
    {error
      ? <p id={`addr-${id}-msg`} className="text-xs text-[#B42318] font-medium">{error}</p>
      : hint && <p id={`addr-${id}-msg`} className="text-xs text-[#4A0404]/70">{hint}</p>}
  </div>
);

export default function AddressForm({ value, onChange, errors, touched, onBlur }) {
  // Result of the last finished lookup; it only counts while it matches the typed PIN.
  const [lookup, setLookup] = useState({ pincode: '' });
  // What the last lookup filled in, so a new PIN can replace it but never overwrite typed text.
  const autofill = useRef({ city: '' });

  useEffect(() => {
    const pincode = value.pincode;
    if (!isPin(pincode)) return;
    let stale = false;
    lookupPincode(pincode).then(found => {
      if (stale) return;
      if (!found) { setLookup({ pincode, status: 'notfound' }); return; }
      const prevCity = autofill.current.city;
      autofill.current = { city: found.city };
      onChange(f => ({
        ...f,
        city: !f.city || f.city === prevCity ? found.city : f.city,
        state: found.state || f.state
      }));
      setLookup({ pincode, status: 'found', areas: found.areas, place: [found.city, found.state].filter(Boolean).join(', ') });
    }).catch(() => {
      if (!stale) setLookup({ pincode, status: 'error' });
    });
    return () => { stale = true; };
  }, [value.pincode, onChange]);

  const status = !isPin(value.pincode) ? 'idle' : lookup.pincode === value.pincode ? lookup.status : 'loading';
  const areas = (status === 'found' && lookup.areas) || [];
  const pinHint = {
    idle: 'We fill in your city and state from this',
    loading: 'Finding your area...',
    found: `Delivering to ${lookup.place}`,
    notfound: 'We could not find this PIN code. Please check it.',
    error: 'Could not look this up. Enter city and state below.'
  }[status];

  const err = (k) => (touched[k] ? errors[k] : undefined);
  const set = (k, v) => onChange(f => ({ ...f, [k]: v }));
  const field = (k, hasHint) => ({
    id: `addr-${k}`,
    name: k,
    value: value[k],
    onChange: e => set(k, e.target.value),
    onBlur: () => onBlur(k),
    'aria-invalid': !!err(k),
    'aria-describedby': err(k) || hasHint ? `addr-${k}-msg` : undefined,
    className: `w-full h-14 px-4 rounded-2xl bg-[#F4E6C5]/20 border outline-none focus:ring-2 focus:ring-[#DA3A36]/30 ${err(k) ? 'border-[#B42318]' : 'border-[#FED3C7] focus:border-[#DA3A36]'}`
  });
  const phoneBlur = (k) => () => { set(k, normalizePhone(value[k])); onBlur(k); };

  const complete = Object.keys(errors).length === 0;
  const a = cleanAddress(value);

  return (
    <div className="space-y-8">
      <fieldset className="space-y-4 min-w-0">
        <legend className="font-bold text-sm text-[#DA3A36] mb-4">Contact details</legend>
        <Field id="name" label="Receiver's full name" error={err('name')}>
          <input {...field('name')} autoComplete="name" maxLength={60} />
        </Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field id="phone" label="Mobile number" hint="The courier will call this number" error={err('phone')}>
            <input {...field('phone', true)} type="tel" autoComplete="tel" maxLength={18} onBlur={phoneBlur('phone')} />
          </Field>
          <Field id="altPhone" label="Alternate number" optional error={err('altPhone')}>
            <input {...field('altPhone')} type="tel" autoComplete="off" maxLength={18} onBlur={phoneBlur('altPhone')} />
          </Field>
        </div>
        <Field id="email" label="Email" hint="For your order confirmation" error={err('email')}>
          <input {...field('email', true)} type="email" autoComplete="email" maxLength={100} />
        </Field>
      </fieldset>

      <fieldset className="space-y-4 min-w-0">
        <legend className="font-bold text-sm text-[#DA3A36] mb-4">Delivery address</legend>
        <Field id="pincode" label="PIN code" hint={pinHint} error={err('pincode') || (status === 'notfound' && pinHint)}>
          <input {...field('pincode', true)} inputMode="numeric" autoComplete="postal-code"
            onChange={e => set('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))} />
        </Field>
        <Field id="doorNo" label="House / flat no. and building" error={err('doorNo')}>
          <input {...field('doorNo')} placeholder="e.g. Flat 4B, Rose Apartments" autoComplete="address-line1" maxLength={80} />
        </Field>
        <Field id="street1" label="Street / road" error={err('street1')}>
          <input {...field('street1')} placeholder="e.g. 3rd Cross Street" autoComplete="address-line2" maxLength={100} />
        </Field>
        <Field id="street2" label="Area / locality" hint={areas.length ? 'Pick a suggestion or type your own' : undefined} error={err('street2')}>
          <input {...field('street2', areas.length > 0)} placeholder="e.g. Sai Nagar" list="addr-areas" autoComplete="address-line3" maxLength={80} />
          <datalist id="addr-areas">{areas.map(n => <option key={n} value={n} />)}</datalist>
        </Field>
        <Field id="landmark" label="Landmark" optional hint="A nearby place that helps the courier find you" error={err('landmark')}>
          <input {...field('landmark', true)} placeholder="e.g. Opposite City Hospital" autoComplete="off" maxLength={80} />
        </Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field id="city" label="City / town" error={err('city')}>
            <input {...field('city')} autoComplete="address-level2" maxLength={50} />
          </Field>
          <Field id="state" label="State" error={err('state')}>
            <select {...field('state')} autoComplete="address-level1">
              <option value="">Select state</option>
              {STATES.map(s => <option key={s}>{s}</option>)}
            </select>
          </Field>
        </div>
      </fieldset>

      {complete && (
        <div className="flex gap-3 p-4 rounded-2xl bg-[#F4E6C5]/40 border border-[#FED3C7] text-sm text-[#4A0404]">
          <MapPin size={18} className="shrink-0 mt-0.5 text-[#DA3A36]" />
          <div className="min-w-0 break-words space-y-1">
            <p className="font-bold">Check your delivery address</p>
            <p>{a.name}, {a.phone}</p>
            <p>{formatAddress(a)}</p>
          </div>
        </div>
      )}
    </div>
  );
}
