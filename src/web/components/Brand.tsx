import mark from '../assets/logo-mark.png';

export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <img
      src={mark}
      width={size}
      height={size}
      alt="易付云"
      draggable={false}
      className="shrink-0 select-none rounded-[22%]"
    />
  );
}
