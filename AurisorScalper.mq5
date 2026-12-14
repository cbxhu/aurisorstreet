//+------------------------------------------------------------------+
//| Aurisors Street 1M scalper (port of server/src/strategy.ts)      |
//| UNPROVEN: loses after costs in backtests. Attach to M1 chart.    |
//+------------------------------------------------------------------+
#property strict
#property version "1.00"
#include <Trade/Trade.mqh>

input bool   AllowRealAccount = false; // Allow trading real money
input double RiskPercent      = 0.5;   // Risk per trade, % of equity
input double DailyLossPercent = 3.0;   // Stop for the day after this loss %
input double MaxSpread        = 0.40;  // Max spread, price units
input double AtrBuffer        = 1.0;
input double MinRR            = 1.5;
input int    SweepBars4h      = 6;
input int    OrderExpiryBars  = 24;
input int    WarmupBars       = 50000; // M1 bars replayed at start
input long   Magic            = 26121401;

input bool   TestMode        = false; // DEMO ONLY: rapid test trades, no strategy
input int    TestSeconds     = 5;     // Seconds between test trades
input int    TestMaxOpen     = 10;    // Max open test trades

//--- book rules (off until tested)
input bool   RuleKeyLevel    = false; // Zone near previous day / 4H swing level
input bool   RuleStrongBreak = false; // Break candle body >= 1 ATR
input bool   RuleObStayValid = false; // Drop OB after close beyond 50% of body
input bool   RuleMitigation  = false; // Swing failure + OB overlapping FVG
input bool   RuleEqualLevels = false; // Sweep only equal highs/lows (4H)
input bool   RuleBpr         = false; // Prefer Balanced Price Range zone
input bool   RuleGaps        = false; // Volume imbalance / void gaps as zones
input bool   RuleDailyBias   = false; // Daily structure must agree
input bool   RuleH1Bias      = false; // 1H structure must agree
input bool   RuleIthBias     = false; // 4H ITH/ITL structure must agree
input bool   RuleDisrespect  = false; // Shift closes through opposing OB
input bool   RuleHtfTarget   = false; // Target 4H swing
input bool   RuleTrail       = false; // Trail stop behind 1M swings
input bool   RuleHtfZone     = false; // Price must tap unbroken 1H FVG/OB in bias dir first

struct Zone    { double lo, hi; int idx; bool isFvg; };
struct Fvg     { int dir; double lo, hi; int idx; bool breakAway; };
struct Swing   { double price; int idx; };
struct Tracker { double hi, lo; };      // 0 = none

CTrade   trade;
MqlRates C[], H[];                      // M1 and 4H candles
Swing    mHigh[], mLow[], hHigh[], hLow[];
Fvg      F[];
Zone     ob[2];                         // 0 = long, 1 = short
int      lastOb[2];
string   used[];
Tracker  m1, h4;
MqlRates forming;
bool     hasForming = false, ready = false;
int      bias = 0, sweptLows = -1000, sweptHighs = -1000, utcOffset = 0;
datetime lastBar = 0, orderPlaced = 0;

//--- helpers -------------------------------------------------------
bool HasEqual(const Swing &a[], int k, double tol)
{
   for(int j = ArraySize(a) - 1; j >= 0 && a[j].idx >= a[k].idx - 200; j--)
      if(j != k && MathAbs(a[j].price - a[k].price) <= tol) return true;
   return false;
}

void AddSwing(Swing &a[], double price, int idx)
{
   int n = ArraySize(a);
   ArrayResize(a, n + 1, 4096);
   a[n].price = price; a[n].idx = idx;
}

// Close-only break of the most recent swing, once per swing.
void Update(Tracker &t, const MqlRates &a[], int i, Swing &highs[], Swing &lows[], bool &up, bool &down)
{
   up = false; down = false;
   if(t.hi > 0 && a[i].close > t.hi) { up = true;   t.hi = 0; }
   if(t.lo > 0 && a[i].close < t.lo) { down = true; t.lo = 0; }
   if(i < 2) return;
   int m = i - 1;
   if(a[m].high > a[m-1].high && a[m].high > a[i].high)   { t.hi = a[m].high; AddSwing(highs, t.hi, m); }
   else if(a[m].low < a[m-1].low && a[m].low < a[i].low)  { t.lo = a[m].low;  AddSwing(lows, t.lo, m); }
}

void Close4h(const MqlRates &bar)
{
   int i = ArraySize(H);
   ArrayResize(H, i + 1, 1024);
   H[i] = bar;
   double tol = 0;
   for(int k = MathMax(0, i - 13); k <= i; k++) tol += (H[k].high - H[k].low) * 0.1 / MathMin(14, i + 1);
   // sweeps of swings confirmed before this bar closed (last 200 bars)
   for(int k = ArraySize(hLow) - 1; k >= 0 && hLow[k].idx >= i - 198; k--)
      if(bar.low < hLow[k].price && bar.close >= hLow[k].price && (!RuleEqualLevels || HasEqual(hLow, k, tol))) { sweptLows = i; break; }
   for(int k = ArraySize(hHigh) - 1; k >= 0 && hHigh[k].idx >= i - 198; k--)
      if(bar.high > hHigh[k].price && bar.close <= hHigh[k].price && (!RuleEqualLevels || HasEqual(hHigh, k, tol))) { sweptHighs = i; break; }
   bool up, down;
   Update(h4, H, i, hHigh, hLow, up, down);
   if(up)   bias = 1;
   if(down) bias = -1;
}

void Add4h(const MqlRates &c)
{
   datetime t = (datetime)((((long)c.time - utcOffset) / 14400) * 14400);
   if(hasForming && forming.time == t)
   {
      forming.high = MathMax(forming.high, c.high);
      forming.low  = MathMin(forming.low, c.low);
      forming.close = c.close;
      return;
   }
   if(hasForming) Close4h(forming);
   forming = c; forming.time = t; hasForming = true;
}

void AddBlock(int d, int i)
{
   int j = i - 1;
   while(j >= 0 && (d == 0 ? C[j].close >= C[j].open : C[j].close <= C[j].open)) j--;
   if(j < 0 || j == lastOb[d]) return;
   lastOb[d] = j;
   double lo = MathMin(C[j].open, C[j].close), hi = MathMax(C[j].open, C[j].close);
   double mid = (lo + hi) / 2;
   for(int k = j + 1; k <= i; k++)
      if(d == 0 ? C[k].close < mid : C[k].close > mid) return;
   for(int k = 0; k < ArraySize(F); k++)
      if(F[k].lo < C[j].high && C[j].low < F[k].hi) { lo = C[j].low; hi = C[j].high; break; }
   if(j > ob[d].idx) { ob[d].lo = lo; ob[d].hi = hi; ob[d].idx = j; ob[d].isFvg = false; }
}

double Atr(int i)
{
   int start = MathMax(0, i - 13);
   double sum = 0;
   for(int j = start; j <= i; j++)
   {
      double prev = (j == 0) ? C[j].close : C[j-1].close;
      sum += MathMax(C[j].high - C[j].low, MathMax(MathAbs(C[j].high - prev), MathAbs(C[j].low - prev)));
   }
   return sum / (i - start + 1);
}

void StoreFvg(const Fvg &f)
{
   int n = ArraySize(F);
   ArrayResize(F, n + 1, 4096);
   F[n] = f;
}

void AddFvg(int i)
{
   if(i < 2) return;
   Fvg f;
   double jump = C[i].open - C[i-1].close;
   if(RuleGaps && MathAbs(jump) > 0.1 * Atr(i))
   {
      f.dir = jump > 0 ? 1 : -1; f.lo = MathMin(C[i].open, C[i-1].close);
      f.hi = MathMax(C[i].open, C[i-1].close); f.idx = i; f.breakAway = false;
      StoreFvg(f);
   }
   if(C[i].low > C[i-2].high)      { f.dir = 1;  f.lo = C[i-2].high; f.hi = C[i].low; }
   else if(C[i].high < C[i-2].low) { f.dir = -1; f.lo = C[i].high;   f.hi = C[i-2].low; }
   else return;
   f.idx = i;
   f.breakAway = (C[i].close < C[i-1].low || C[i].close > C[i-1].high);
   StoreFvg(f);
}

double Target(const Swing &a[], double entry, double minReward, int i, int sign)
{
   double best = 0;
   for(int k = 0; k < ArraySize(a); k++)
   {
      if(a[k].idx >= i || (a[k].price - entry) * sign < minReward) continue;
      if(best == 0 || (a[k].price - best) * sign < 0) best = a[k].price;
   }
   return best;
}

// Structure direction on a higher timeframe; ith = intermediate-term swings.
int TfBias(ENUM_TIMEFRAMES tf, bool ith)
{
   MqlRates r[];
   int n = CopyRates(_Symbol, tf, 1, 500, r);
   double hi = 0, lo = 0, h1 = 0, h2 = 0, l1 = 0, l2 = 0;
   int b = 0;
   for(int i = 0; i < n; i++)
   {
      if(hi > 0 && r[i].close > hi) { b = 1;  hi = 0; }
      if(lo > 0 && r[i].close < lo) { b = -1; lo = 0; }
      if(i < 2) continue;
      int m = i - 1;
      if(r[m].high > r[m-1].high && r[m].high > r[i].high)
      {
         double x = r[m].high;
         if(!ith) hi = x;
         else if(h2 > h1 && h2 > x) hi = h2;
         h1 = h2; h2 = x;
      }
      if(r[m].low < r[m-1].low && r[m].low < r[i].low)
      {
         double x = r[m].low;
         if(!ith) lo = x;
         else if(l2 > 0 && l1 > 0 && l2 < l1 && l2 < x) lo = l2;
         l1 = l2; l2 = x;
      }
   }
   return b;
}

bool NearKeyLevel(const Zone &z)
{
   double edge = (bias == 1) ? z.lo : z.hi, tol = 2 * Atr(z.idx);
   int day = iBarShift(_Symbol, PERIOD_D1, C[z.idx].time) + 1;
   double prev = (bias == 1) ? iLow(_Symbol, PERIOD_D1, day) : iHigh(_Symbol, PERIOD_D1, day);
   if(MathAbs(edge - prev) <= tol) return true;
   int n = (bias == 1) ? ArraySize(hLow) : ArraySize(hHigh);
   for(int k = n - 1; k >= MathMax(0, n - 10); k--)
      if(MathAbs(edge - ((bias == 1) ? hLow[k].price : hHigh[k].price)) <= tol) return true;
   return false;
}

bool BookRules(const Zone &z, int i)
{
   if(RuleStrongBreak && MathAbs(C[i].close - C[i].open) < Atr(i)) return false;
   if(RuleObStayValid && !z.isFvg)
   {
      double mid = (C[z.idx].open + C[z.idx].close) / 2;
      for(int k = z.idx + 1; k <= i; k++)
         if(bias == 1 ? C[k].close < mid : C[k].close > mid) return false;
   }
   if(RuleMitigation)
   {
      int n = (bias == 1) ? ArraySize(mLow) : ArraySize(mHigh);
      if(n < 2 || z.isFvg) return false;
      if(bias == 1 ? mLow[n-1].price <= mLow[n-2].price : mHigh[n-1].price >= mHigh[n-2].price) return false;
      bool overlap = false;
      for(int k = ArraySize(F) - 1; k >= 0 && F[k].idx >= z.idx - 5; k--)
         if(F[k].dir == bias && F[k].lo < z.hi && z.lo < F[k].hi) { overlap = true; break; }
      if(!overlap) return false;
   }
   if(RuleDisrespect)
   {
      int o = (bias == 1) ? 1 : 0;
      if(ob[o].idx < 0 || (bias == 1 ? C[i].close <= ob[o].hi : C[i].close >= ob[o].lo)) return false;
   }
   if(RuleKeyLevel && !NearKeyLevel(z)) return false;
   if(RuleDailyBias && TfBias(PERIOD_D1, false) != bias) return false;
   if(RuleH1Bias && TfBias(PERIOD_H1, false) != bias) return false;
   if(RuleIthBias && TfBias(PERIOD_H4, true) != bias) return false;
   return true;
}

// Overlap of the newest same-direction FVG with a recent opposite one.
bool FindBpr(Zone &z, int i)
{
   for(int k = ArraySize(F) - 1; k >= 0 && F[k].idx >= i - 60; k--)
   {
      if(F[k].dir != bias || F[k].idx >= i) continue;
      for(int j = k - 1; j >= 0 && F[j].idx >= F[k].idx - 20; j--)
      {
         double lo = MathMax(F[k].lo, F[j].lo), hi = MathMin(F[k].hi, F[j].hi);
         if(F[j].dir == -bias && lo < hi) { z.lo = lo; z.hi = hi; z.idx = F[k].idx; z.isFvg = true; return true; }
      }
   }
   return false;
}

// Feed one closed M1 candle; returns true when there is a signal.
bool Push(const MqlRates &c, bool canTrade, int &dir, double &entry, double &stop, double &target)
{
   Add4h(c);
   int i = ArraySize(C);
   ArrayResize(C, i + 1, 100000);
   C[i] = c;
   AddFvg(i);
   bool up, down;
   Update(m1, C, i, mHigh, mLow, up, down);
   if(up)   AddBlock(0, i);
   if(down) AddBlock(1, i);

   if(!canTrade || bias == 0) return false;
   if(bias == 1 ? !up : !down) return false;
   int swept = (bias == 1) ? sweptLows : sweptHighs;
   if(ArraySize(H) - 1 - swept >= SweepBars4h) return false;

   int d = (bias == 1) ? 0 : 1;
   Zone z = ob[d];
   for(int k = ArraySize(F) - 1; k >= 0; k--)
   {
      if(z.idx >= 0 && F[k].idx < ob[d].idx) break;
      if(F[k].idx < i && F[k].dir == bias && !F[k].breakAway)
      { z.lo = F[k].lo; z.hi = F[k].hi; z.idx = F[k].idx; z.isFvg = true; break; }
   }
   if(RuleMitigation) z = ob[d];
   else if(RuleBpr) FindBpr(z, i);
   if(z.idx < 0 || !BookRules(z, i)) return false;
   string key = IntegerToString(z.idx) + (z.isFvg ? "f" : "o");
   for(int k = ArraySize(used) - 1; k >= 0; k--)
      if(used[k] == key) return false;

   entry = (bias == 1) ? z.hi : z.lo;
   if(bias == 1 ? c.close <= entry : c.close >= entry) return false;
   stop = (bias == 1) ? z.lo - AtrBuffer * Atr(i) : z.hi + AtrBuffer * Atr(i);
   double need = MinRR * MathAbs(entry - stop);
   target = (bias == 1) ? Target(mHigh, entry, need, i, 1) : Target(mLow, entry, need, i, -1);
   if(RuleHtfTarget)
      target = (bias == 1) ? Target(hHigh, entry, need, INT_MAX, 1) : Target(hLow, entry, need, INT_MAX, -1);
   if(target == 0) return false;

   int n = ArraySize(used);
   ArrayResize(used, n + 1, 1024);
   used[n] = key;
   dir = bias;
   return true;
}

//--- trading -------------------------------------------------------
ulong MyOrder()
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong t = OrderGetTicket(i);
      if(t > 0 && OrderGetString(ORDER_SYMBOL) == _Symbol && OrderGetInteger(ORDER_MAGIC) == Magic) return t;
   }
   return 0;
}

bool HasPosition()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetSymbol(i) == _Symbol && PositionGetInteger(POSITION_MAGIC) == Magic) return true;
   return false;
}

bool DailyLimitHit()
{
   string name = "AS_" + IntegerToString(Magic) + "_" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))
                 + "_" + TimeToString(TimeCurrent(), TIME_DATE);
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   if(!GlobalVariableCheck(name)) GlobalVariableSet(name, equity);
   double start = GlobalVariableGet(name);
   if(GlobalVariableCheck(name + "_stop")) return true;
   if(equity > start * (1 - DailyLossPercent / 100.0)) return false;
   GlobalVariableSet(name + "_stop", 1);
   return true;
}

double Lots(int dir, double entry, double stop)
{
   double loss = 0;
   if(!OrderCalcProfit(dir == 1 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, _Symbol, 1.0, entry, stop, loss) || loss >= 0) return 0;
   double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double lots = MathFloor(AccountInfoDouble(ACCOUNT_EQUITY) * RiskPercent / 100.0 / -loss / step) * step;
   if(lots < SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN)) return 0; // skip: would risk too much
   return MathMin(lots, SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX));
}

void Place(int dir, double entry, double stop, double target)
{
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK), bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double gap = SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * _Point;
   if(ask - bid > MaxSpread) { Print("Skip: spread ", ask - bid); return; }
   if(dir == 1 ? entry >= ask - gap : entry <= bid + gap) { Print("Skip: price too close to entry"); return; }
   double lots = Lots(dir, entry, stop);
   if(lots <= 0) { Print("Skip: min lot risks more than RiskPercent"); return; }
   entry = NormalizeDouble(entry, _Digits);
   stop = NormalizeDouble(stop, _Digits);
   target = NormalizeDouble(target, _Digits);
   bool ok = (dir == 1) ? trade.BuyLimit(lots, entry, _Symbol, stop, target)
                        : trade.SellLimit(lots, entry, _Symbol, stop, target);
   if(ok) orderPlaced = iTime(_Symbol, PERIOD_M1, 0);
   else Print("Order failed: ", trade.ResultRetcodeDescription());
}

bool Warmup()
{
   MqlRates r[];
   int n = CopyRates(_Symbol, PERIOD_M1, 1, WarmupBars, r);
   if(n < 1000) return false;
   int dir; double e, s, t;
   for(int i = 0; i < n; i++) Push(r[i], false, dir, e, s, t);
   lastBar = r[n-1].time;
   Print("Warmup done: ", n, " M1 bars, ", ArraySize(H), " 4H bars");
   return true;
}

int OnInit()
{
   if(!AllowRealAccount && AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_REAL)
   {
      Print("Real account: set AllowRealAccount=true to trade it.");
      return INIT_FAILED;
   }
   ArrayResize(C, 0); ArrayResize(H, 0); ArrayResize(F, 0); ArrayResize(used, 0);
   ArrayResize(mHigh, 0); ArrayResize(mLow, 0); ArrayResize(hHigh, 0); ArrayResize(hLow, 0);
   m1.hi = m1.lo = h4.hi = h4.lo = 0;
   ob[0].idx = ob[1].idx = -1;
   lastOb[0] = lastOb[1] = -1;
   bias = 0; sweptLows = sweptHighs = -1000; hasForming = false; ready = false;
   utcOffset = (int)MathRound((TimeTradeServer() - TimeGMT()) / 3600.0) * 3600;
   trade.SetExpertMagicNumber(Magic);
   trade.SetTypeFillingBySymbol(_Symbol);
   return INIT_SUCCEEDED;
}

void Trail()
{
   if(!HasPosition()) return;
   bool buy = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY;
   int n = buy ? ArraySize(mLow) : ArraySize(mHigh);
   if(n == 0) return;
   double sl = PositionGetDouble(POSITION_SL), open = PositionGetDouble(POSITION_PRICE_OPEN);
   double a = Atr(ArraySize(C) - 1);
   double next = NormalizeDouble(buy ? mLow[n-1].price - a : mHigh[n-1].price + a, _Digits);
   double px = SymbolInfoDouble(_Symbol, buy ? SYMBOL_BID : SYMBOL_ASK);
   // only once the swing locks in at least break-even
   if(buy ? (next > sl && next >= open && next < px) : (next < sl && next <= open && next > px))
      trade.PositionModify((ulong)PositionGetInteger(POSITION_TICKET), next, PositionGetDouble(POSITION_TP));
}

void TestTrade()
{
   static datetime last = 0;
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO) return;
   if(TimeCurrent() - last < MathMax(TestSeconds, 1) || DailyLimitHit()) return;
   int open = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetSymbol(i) == _Symbol && PositionGetInteger(POSITION_MAGIC) == Magic) open++;
   if(open >= TestMaxOpen) return;
   last = TimeCurrent();
   // follow the last closed M1 candle; this is NOT a strategy
   bool buy = iClose(_Symbol, PERIOD_M1, 1) >= iOpen(_Symbol, PERIOD_M1, 1);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK), bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double dist = MathMax(2.0, SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) * _Point + (ask - bid));
   double lots = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   bool ok = buy ? trade.Buy(lots, _Symbol, ask, NormalizeDouble(bid - dist, _Digits), NormalizeDouble(bid + dist, _Digits))
                 : trade.Sell(lots, _Symbol, bid, NormalizeDouble(ask + dist, _Digits), NormalizeDouble(ask - dist, _Digits));
   if(!ok) Print("Test order failed: ", trade.ResultRetcodeDescription());
}

void OnTick()
{
   if(TestMode) { TestTrade(); return; }
   if(!ready) { ready = Warmup(); return; }
   bool limitHit = DailyLimitHit();
   ulong order = MyOrder();
   if(order > 0 && (limitHit || iTime(_Symbol, PERIOD_M1, 0) - orderPlaced >= OrderExpiryBars * 60))
      trade.OrderDelete(order);

   datetime now = iTime(_Symbol, PERIOD_M1, 0);
   MqlRates r[];
   int n = CopyRates(_Symbol, PERIOD_M1, lastBar + 60, now - 1, r);
   if(n <= 0) return;
   int dir = 0; double entry = 0, stop = 0, target = 0;
   for(int i = 0; i < n; i++)
   {
      if(r[i].time <= lastBar || r[i].time >= now) continue;
      bool can = (i == n - 1) && !limitHit && MyOrder() == 0 && !HasPosition();
      if(Push(r[i], can, dir, entry, stop, target)) Place(dir, entry, stop, target);
      lastBar = r[i].time;
   }
   if(RuleTrail) Trail();
}
