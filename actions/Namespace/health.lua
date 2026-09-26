-- Health of a parking Namespace, so its parking state reaches the
-- Application's status line: Argo CD rolls resource health up into the
-- Application's health. The status is one of Argo's own; the message carries
-- the parking state in words.
--
--   parked (a force-downtime window is active)   Suspended
--   pinned down (force-downtime "true")           Suspended
--   both force keys active                        Degraded
--   everything else                               Healthy
--
-- It sees only the Namespace's annotations. The Lua sandbox has no timezone
-- data, so it cannot tell whether the schedule has the namespace parked right
-- now, and it cannot see pods, so Starting and Parking do not show here; the
-- extension's panel shows those. Times are shown in UTC.
local os = require("os")
local string = require("string")
local hs = { status = "Healthy", message = "" }
local ann = obj.metadata.annotations or {}
if ann["environment-parking/enabled"] ~= "true" then
  return hs
end

local function fl(x) return x - x % 1 end
local function pad2(n) if n < 10 then return "0" .. n end return "" .. n end

-- Days since 1970-01-01 for a civil date (proleptic Gregorian).
local function days(y, m, d)
  if m <= 2 then y = y - 1 end
  local era = fl(y / 400)
  local yoe = y - era * 400
  local mp = m > 2 and m - 3 or m + 9
  local doy = fl((153 * mp + 2) / 5) + d - 1
  local doe = yoe * 365 + fl(yoe / 4) - fl(yoe / 100) + doy
  return era * 146097 + doe - 719468
end

-- An RFC3339 timestamp as Unix seconds, or nil.
local function epoch(s)
  local y, mo, d, h, mi, se, rest = string.match(s, "^(%d%d%d%d)%-(%d%d)%-(%d%d)T(%d%d):(%d%d):(%d%d)%.?%d*(.*)$")
  if y == nil then return nil end
  local off = 0
  if rest ~= "Z" then
    local sign, oh, om = string.match(rest, "^([%+%-])(%d%d):(%d%d)$")
    if sign == nil then return nil end
    off = (tonumber(oh) * 3600 + tonumber(om) * 60) * (sign == "+" and 1 or -1)
  end
  local t = days(tonumber(y), tonumber(mo), tonumber(d)) * 86400
    + tonumber(h) * 3600 + tonumber(mi) * 60 + tonumber(se)
  return t - off
end

-- Unix seconds as "YYYY-MM-DD HH:MM UTC".
local function shown(ts)
  local z = fl(ts / 86400) + 719468
  local era = fl(z / 146097)
  local doe = z - era * 146097
  local yoe = fl((doe - fl(doe / 1460) + fl(doe / 36524) - fl(doe / 146096)) / 365)
  local doy = doe - (365 * yoe + fl(yoe / 4) - fl(yoe / 100))
  local mp = fl((5 * doy + 2) / 153)
  local d = doy - fl((153 * mp + 2) / 5) + 1
  local m = mp < 10 and mp + 3 or mp - 9
  local y = yoe + era * 400
  if m <= 2 then y = y + 1 end
  local secs = ts % 86400
  return y .. "-" .. pad2(m) .. "-" .. pad2(d) .. " " .. pad2(fl(secs / 3600)) .. ":" .. pad2(fl(secs % 3600 / 60)) .. " UTC"
end

-- How a force value reads now: kind is "none", "window", "pinned" or "other".
local now = os.time()
local function force(v)
  if v == nil or v == "" then return { kind = "none" } end
  local lower = string.lower(v)
  if lower == "true" or lower == "always" then return { kind = "pinned", raw = v, active = true } end
  if lower == "false" or lower == "never" then return { kind = "pinned", raw = v, active = false } end
  local a, b = string.match(v, "^%s*(%S+)%s*%-%s*(%S+)%s*$")
  local from, to = a and epoch(a), b and epoch(b)
  if from ~= nil and to ~= nil then
    return { kind = "window", raw = v, from = from, to = to, active = from <= now and now < to, pending = now < from }
  end
  return { kind = "other", raw = v }
end

local fu = force(ann["downscaler/force-uptime"])
local fd = force(ann["downscaler/force-downtime"])
local schedule = ann["downscaler/uptime"]
local follows = (schedule and schedule ~= "") and ("Follows its schedule: " .. schedule) or "No schedule set"

if fu.active and fd.active then
  hs.status = "Degraded"
  hs.message = "Misconfigured: both force keys are set; nothing will scale"
elseif fd.active then
  hs.status = "Suspended"
  if fd.kind == "window" then
    hs.message = "Parked until " .. shown(fd.to)
  else
    hs.message = 'Pinned: force-downtime is set to "' .. fd.raw .. '"'
  end
elseif fu.active then
  if fu.kind == "window" then
    hs.message = "Running on demand until " .. shown(fu.to)
  else
    hs.message = 'Pinned: force-uptime is set to "' .. fu.raw .. '"'
  end
elseif fd.kind == "other" or fu.kind == "other" then
  local k, f = "force-downtime", fd
  if fu.kind == "other" then k, f = "force-uptime", fu end
  hs.message = k .. ' holds "' .. f.raw .. '", which this check cannot read'
elseif fd.pending then
  hs.message = follows .. "; a park window starts " .. shown(fd.from)
elseif fu.pending then
  hs.message = follows .. "; an on-demand window starts " .. shown(fu.from)
else
  hs.message = follows
end
return hs
