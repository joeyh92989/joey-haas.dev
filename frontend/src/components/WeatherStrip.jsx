import { adminCopy } from '../content/adminCopy.js'
import {
  closetCard,
  TODAY_HIGH,
  TODAY_HOURS,
  TODAY_LOW,
  TODAY_SENTENCE,
  TODAY_TEMPS,
  TODAY_WEATHER,
} from './closetClasses.js'

/**
 * The morning low, the afternoon high, the read and the hours. Shared by
 * Today and the Week page's open day.
 *
 * @param {{weather: {low: number, high: number, sentence: string, hours?: {label: string, temp: number}[]}}} props
 */
export default function WeatherStrip({ weather }) {
  return (
    <section
      className={`${closetCard} today-weather ${TODAY_WEATHER}`}
      aria-label={adminCopy.closetToday.weather}
    >
      <p className={`today-temps ${TODAY_TEMPS}`}>
        <span className={`today-low ${TODAY_LOW}`}>{weather.low}°</span>
        <span aria-hidden="true"> → </span>
        <span className="visually-hidden"> {adminCopy.closetToday.to} </span>
        <span className={`today-high ${TODAY_HIGH}`}>{weather.high}°</span>
      </p>
      <p className={`today-sentence ${TODAY_SENTENCE}`}>{weather.sentence}</p>
      {weather.hours?.length > 0 && (
        <ol className={`today-hours ${TODAY_HOURS}`}>
          {weather.hours.map((hour) => (
            <li key={hour.label}>
              <span>{hour.label}</span> {hour.temp}°
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
