// Shared address rules: used by checkout (validation) and the shipping slip (printing).

export const STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh',
  'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep',
  'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal'
];

// Also the on-screen order of the fields.
export const EMPTY_ADDRESS = {
  name: '', phone: '', altPhone: '', email: '', pincode: '', doorNo: '', street1: '', street2: '',
  landmark: '', city: '', state: ''
};

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// Accepts "+91 98765 43210", "098765 43210" etc. and returns the 10 digit number.
export const normalizePhone = (v) => {
  const digits = String(v ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
};

export const cleanAddress = (form) => {
  const out = {};
  Object.keys(EMPTY_ADDRESS).forEach(k => { out[k] = clean(form[k]); });
  out.phone = normalizePhone(out.phone);
  out.altPhone = normalizePhone(out.altPhone);
  return out;
};

const normalizeState = (name) => {
  const key = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
  const aliases = { orissa: 'Odisha', pondicherry: 'Puducherry', uttaranchal: 'Uttarakhand', chattisgarh: 'Chhattisgarh', newdelhi: 'Delhi' };
  const k = key(name || '');
  return STATES.find(s => key(s) === k) || aliases[k] || '';
};

const isPhone = (v) => /^[6-9]\d{9}$/.test(v) && !/^(\d)\1{9}$/.test(v);

export const validateAddress = (form) => {
  const a = cleanAddress(form);
  const e = {};
  if (!/\p{L}.*\p{L}/u.test(a.name)) e.name = "Enter the receiver's full name";
  if (!isPhone(a.phone)) e.phone = 'Enter a valid 10-digit mobile number';
  if (a.altPhone && !isPhone(a.altPhone)) e.altPhone = 'Enter a valid 10-digit number or leave empty';
  else if (a.altPhone && a.altPhone === a.phone) e.altPhone = 'Use a number different from the first one';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a.email)) e.email = 'Enter a valid email address';
  if (!/^[1-9]\d{5}$/.test(a.pincode)) e.pincode = 'Enter a valid 6-digit PIN code';
  if (!/[\p{L}\d]/u.test(a.doorNo)) e.doorNo = 'Enter your house / flat number and building';
  if (a.street1.length < 3) e.street1 = 'Enter your street or road name';
  if (a.street2.length < 3) e.street2 = 'Enter your area or locality';
  if (a.city.length < 2) e.city = 'Enter your city or town';
  if (!STATES.includes(a.state)) e.state = 'Select your state';
  // The slip is printed in a Latin font, and couriers sort on English text.
  ['name', 'doorNo', 'street1', 'street2', 'landmark', 'city'].forEach(k => {
    if (!e[k] && /[^ -ÿ‐-…]/.test(a[k])) e[k] = 'Please type this in English letters';
  });
  return e;
};

export const formatAddress = (a) => [
  a.doorNo, a.street1, a.street2, a.landmark && `Landmark: ${a.landmark}`, a.city,
  [a.state, a.pincode].filter(Boolean).join(' - ')
].filter(Boolean).join(', ');

// India Post directory. Returns null when the PIN does not exist; throws when the service is unavailable.
export const lookupPincode = async (pincode) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`PIN lookup failed (${res.status})`);
    const [data] = await res.json();
    const offices = data?.PostOffice;
    if (!offices?.length) {
      if (/no records/i.test(data?.Message || '')) return null;
      throw new Error('PIN lookup unavailable');
    }
    const delivery = offices.filter(o => o.DeliveryStatus === 'Delivery');
    return {
      city: offices[0].District,
      state: normalizeState(offices[0].State),
      areas: [...new Set((delivery.length ? delivery : offices).map(o => o.Name))].sort()
    };
  } finally {
    clearTimeout(timer);
  }
};
