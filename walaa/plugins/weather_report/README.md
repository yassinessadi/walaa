# Weather report

Today's weather for a place, in one line, from [Open-Meteo](https://open-meteo.com) (free, no key).

It is also the example of a Walaa plugin:

- `connectors/openmeteo_daily.json`: the web API (a connector, like Tools → Make a connector).
- `blocs/weather-report-today.bloc`: the logic, in the Bloc language.
- `plugin.json`: the plugin, and the tool `weather_report.today` whose action runs that bloc.

In a bloc: `use tool weather_report.today with city = "Rabat", latitude = 34.02, longitude = -6.83 -> line`.
