import { CHIP_INPUT, WATCH_CHIP } from '../watchLogClasses.js'

/**
 * A radio drawn as a chip: the native input stays, invisible, on top, so it
 * keeps its keyboard and screen-reader behaviour.
 *
 * @param {object} props
 * @param {string} props.name
 * @param {string | number} props.value
 * @param {boolean} props.checked
 * @param {() => void} props.onChange
 * @param {() => void} [props.onClick]
 * @param {string} [props.className]
 * @param {import('react').ReactNode} props.children
 */
export default function Chip({
  name,
  value,
  checked,
  onChange,
  onClick,
  className,
  children,
}) {
  return (
    <label className={className ? `${WATCH_CHIP} ${className}` : WATCH_CHIP}>
      <input
        className={CHIP_INPUT}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        onClick={onClick}
      />
      {children}
    </label>
  )
}
