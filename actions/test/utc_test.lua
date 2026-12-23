-- Fixed-epoch cases for utc() in ../Namespace/_window.lua, which formats
-- RFC3339 UTC by arithmetic because Argo's sandboxed os.date ignores "!" when
-- given a timestamp. Runs under any Lua 5.1+ (gopher-lua is 5.1 semantics):
--   lua utc_test.lua
-- Expected strings come from `date -u -r <epoch>` / Python datetime.
local src = assert(io.open("../Namespace/_window.lua")):read("*a")
local chunk = assert((loadstring or load)(src .. "\nreturn utc, window", "_window.lua"))
local utc, window = chunk()

local cases = {
  { 0,          "1970-01-01T00:00:00Z" },
  { 86399,      "1970-01-01T23:59:59Z" },
  { 86400,      "1970-01-02T00:00:00Z" },
  { 951782400,  "2000-02-29T00:00:00Z" },  -- leap day, century year
  { 951868799,  "2000-02-29T23:59:59Z" },
  { 1709164800, "2024-02-29T00:00:00Z" },  -- leap day
  { 1709251199, "2024-02-29T23:59:59Z" },
  { 1709251200, "2024-03-01T00:00:00Z" },
  { 1735689599, "2024-12-31T23:59:59Z" },  -- year boundary
  { 1735689600, "2025-01-01T00:00:00Z" },
  { 1790282356, "2026-09-24T20:39:16Z" },  -- a window written by a real start action
  { 1790282356 + 7200, "2026-09-24T22:39:16Z" },
  { 2147483647, "2038-01-19T03:14:07Z" },  -- past the 32-bit boundary
  { 2147483648, "2038-01-19T03:14:08Z" },
  { 4102444799, "2099-12-31T23:59:59Z" },
  { 4102444800, "2100-01-01T00:00:00Z" },  -- 2100 is not a leap year
  { 4107542400, "2100-03-01T00:00:00Z" },
}

local failed = 0
for _, c in ipairs(cases) do
  local got = utc(c[1])
  if got ~= c[2] then
    failed = failed + 1
    io.stderr:write(string.format("utc(%d) = %s, want %s\n", c[1], got, c[2]))
  end
end

-- window(): presets accepted, everything else rejected with the operator-facing message
for _, d in ipairs({ "1h", "2h", "4h", "8h" }) do
  local ok, w = pcall(window, d)
  if not ok or not w:match("^%d%d%d%d%-%d%d%-%d%dT%d%d:%d%d:%d%dZ %- %d%d%d%d%-%d%d%-%d%dT%d%d:%d%d:%d%dZ$") then
    failed = failed + 1
    io.stderr:write(string.format("window(%s) -> %s\n", d, tostring(w)))
  end
end
for _, d in ipairs({ "9h", "", "2H", nil }) do
  local ok, err = pcall(window, d)
  if ok or not tostring(err):match("duration must be one of 1h, 2h, 4h, 8h") then
    failed = failed + 1
    io.stderr:write(string.format("window(%s) should be rejected, got %s\n", tostring(d), tostring(err)))
  end
end

if failed > 0 then
  io.stderr:write(failed .. " utc()/window() case(s) failed\n")
  os.exit(1)
end
print(string.format("utc()/window(): %d cases ok", #cases + 8))
