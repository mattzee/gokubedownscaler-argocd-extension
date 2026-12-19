-- Shared by resume and pause: an absolute downscaler timespan "<now> - <end>"
-- in UTC, which is the format its absoluteTimeSpanRegex accepts (F3, V5).
-- Presets only; a free-form duration would let a typo pause something for a
-- year. os.time/os.date are the only os functions the sandbox exposes.
--
-- Why the date is formatted by hand: Argo's sandboxed os.date drops the "!"
-- (UTC) flag whenever a second argument is passed (util/lua/oslib_safe.go,
-- osDate: `t = time.Unix(arg2)` after the UTC branch), so
-- os.date("!%Y-%m-%dT%XZ", now + secs) is rendered in the server's local zone.
-- argocd-server runs in UTC so that happens to work in the cluster, but
-- `argocd admin settings resource-overrides run-action` on a laptop prints
-- local time with a Z suffix. Civil-from-days arithmetic below is zone-free.
-- The sandbox has no math or string library, hence fl() and pad2().
local os = require("os")
local presets = { ["1h"] = 3600, ["2h"] = 7200, ["4h"] = 14400, ["8h"] = 28800 }
local function fl(x) return x - x % 1 end
local function pad2(n) if n < 10 then return "0" .. n end return "" .. n end
local function utc(ts)
  local secs = ts % 86400
  local days = fl(ts / 86400)
  local z = days + 719468
  local era = fl(z / 146097)
  local doe = z - era * 146097
  local yoe = fl((doe - fl(doe / 1460) + fl(doe / 36524) - fl(doe / 146096)) / 365)
  local doy = doe - (365 * yoe + fl(yoe / 4) - fl(yoe / 100))
  local mp = fl((5 * doy + 2) / 153)
  local d = doy - fl((153 * mp + 2) / 5) + 1
  local m = mp < 10 and mp + 3 or mp - 9
  local y = yoe + era * 400
  if m <= 2 then y = y + 1 end
  return y .. "-" .. pad2(m) .. "-" .. pad2(d) .. "T"
    .. pad2(fl(secs / 3600)) .. ":" .. pad2(fl(secs % 3600 / 60)) .. ":" .. pad2(secs % 60) .. "Z"
end
local function window(duration)
  local secs = presets[duration or ""]
  if secs == nil then
    error("duration must be one of 1h, 2h, 4h, 8h (got '" .. tostring(duration) .. "')", 0)
  end
  local now = os.time()
  return utc(now) .. " - " .. utc(now + secs)
end

-- An explicit end, as whole Unix seconds. The UI uses it for what the Lua cannot
-- work out itself because the sandbox has no timezone data: "end of day" in the
-- schedule's zone for resume, and "until the schedule next wakes it" for pause.
-- Bounded by maxSecs so a bad value cannot hold a namespace for a month.
local function windowUntil(untilParam, maxSecs)
  local n = tonumber(untilParam)
  local now = os.time()
  if n == nil or n ~= fl(n) then
    error("until must be whole Unix seconds (got '" .. tostring(untilParam) .. "')", 0)
  end
  if n <= now + 60 then
    error("until must be more than a minute from now (got " .. utc(n) .. ")", 0)
  end
  if n > now + maxSecs then
    error("until is too far ahead: at most " .. fl(maxSecs / 3600) .. "h from now (got " .. utc(n) .. ")", 0)
  end
  return utc(now) .. " - " .. utc(n)
end

-- duration or until, exactly one. Argo's action form sends every declared
-- parameter, so an empty string counts as not given.
local function given(v) return v ~= nil and v ~= "" end
local function windowFrom(params, maxSecs)
  local d, u = params["duration"], params["until"]
  if given(d) and given(u) then
    error("give duration or until, not both", 0)
  end
  if given(u) then return windowUntil(u, maxSecs) end
  return window(d)
end
