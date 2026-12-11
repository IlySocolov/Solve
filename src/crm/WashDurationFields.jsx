export default function WashDurationFields({ minutes, max = 1440 }) {
  return <fieldset className="wash-duration-fields">
    <legend>Длительность</legend>
    <label>Часы<input name="durationHours" type="number" inputMode="numeric" min="0"
      max={Math.floor(max / 60)} step="1" defaultValue={Math.floor((minutes ?? 0) / 60)} required /></label>
    <label>Минуты<input name="durationMinutes" type="number" inputMode="numeric" min="0"
      max="59" step="1" defaultValue={(minutes ?? 0) % 60} required /></label>
  </fieldset>
}
