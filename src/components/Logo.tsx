export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M4 20 32 7l28 13-28 14L4 20Z" fill="#3979B9" />
      <path d="M15 27v13c9 7 25 7 34 0V27L32 37 15 27Z" fill="#163A63" />
      <path d="M55 23v18" stroke="#3979B9" strokeWidth="3" strokeLinecap="round" />
      <circle cx="55" cy="44" r="3" fill="#E6B85C" />
      <path d="M14 44c7-3 13-2 18 2v11c-5-4-11-5-18-2V44Zm36 0c-7-3-13-2-18 2v11c5-4 11-5 18-2V44Z" fill="#DCEBFA" stroke="#163A63" strokeWidth="2" strokeLinejoin="round" />
      <path d="M32 46v11" stroke="#3979B9" strokeWidth="2" />
    </svg>
  );
}
