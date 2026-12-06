package com.fiorematch.quest;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import com.meta.horizon.platform.ovr.Core;
import com.meta.horizon.platform.ovr.enums.AccountAgeCategory;
import com.meta.horizon.platform.ovr.enums.OfferTerm;
import com.meta.horizon.platform.ovr.enums.PlatformInitializeResult;
import com.meta.horizon.platform.ovr.enums.ProductType;
import com.meta.horizon.platform.ovr.models.*;
import com.meta.horizon.platform.ovr.requests.*;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;

final class HorizonStore {
    static final String PLUS = "fiore_plus_monthly", VIP = "fiore_vip_monthly";
    private final Handler main = new Handler(Looper.getMainLooper());

    static final class Offer {
        final String sku, price;
        Offer(String sku, String price) { this.sku = sku; this.price = price; }
    }
    static final class Proof {
        final String owner, nonce;
        Proof(String owner, String nonce) { this.owner = owner; this.nonce = nonce; }
    }
    private <T> CompletableFuture<T> call(Supplier<Request<T>> start, int timeoutMs) {
        CompletableFuture<T> result = new CompletableFuture<>();
        Runnable timeout = () -> result.completeExceptionally(new IllegalStateException("store_timeout"));
        if (timeoutMs > 0) main.postDelayed(timeout, timeoutMs);
        result.whenComplete((data, ex) -> main.removeCallbacks(timeout));
        try {
            Request<T> request = start.get();
            request.onSuccess(data -> main.post(() -> result.complete(data)));
            request.onError(err -> {
                String code = "store_unavailable";
                try {
                    if ("user_canceled".equals(new JSONObject(err.getMessage()).optString("category"))) code = "canceled";
                } catch (Exception ignored) {}
                String reason = code;
                main.post(() -> result.completeExceptionally(new IllegalStateException(reason)));
            });
        } catch (RuntimeException | LinkageError ex) {
            result.completeExceptionally(new IllegalStateException("store_unavailable"));
        }
        return result;
    }
    @SuppressWarnings("unchecked")
    CompletableFuture<Void> open(Activity activity, String appId) {
        return call(() -> Core.asyncInitialize(appId, activity), 12000)
            .thenCompose(init -> {
                if (init.getResult() != PlatformInitializeResult.Success) throw new IllegalStateException("entitlement");
                return this.<Object>call(() -> (Request<Object>) Entitlements.getIsViewerEntitled(), 12000);
            })
            .thenCompose(ignored -> this.<UserAccountAgeCategory>call(UserAgeCategory::get, 12000)
                // A missing or unknown age signal is not proof of a minor: registration on the site
                // still requires the user to confirm they are 18+. Only accounts Meta marks as
                // child or teen are stopped here.
                .handle((category, ex) -> ex == null ? category.getAgeCategory() : AccountAgeCategory.Unknown))
            .thenAccept(age -> {
                if (age == AccountAgeCategory.Ch || age == AccountAgeCategory.Tn) throw new IllegalStateException("adult_required");
            });
    }
    CompletableFuture<Proof> proof() {
        return call(Users::getLoggedInUser, 10000).thenCompose(user ->
            call(Users::getUserProof, 10000).thenApply(proof ->
                new Proof(Long.toUnsignedString(user.getID()), proof.getValue())));
    }
    CompletableFuture<Map<String, Offer>> catalog() {
        Map<String, Offer> offers = new HashMap<>();
        return call(() -> IAP.getProductsBySKU(new String[]{PLUS, VIP}), 12000)
            .thenCompose(page -> readPage(page, offers));
    }
    private CompletableFuture<Map<String, Offer>> readPage(ProductArray page, Map<String, Offer> offers) {
        for (Product product : page.getElements()) {
            if (product.getType() != ProductType.SUBSCRIPTION) continue;
            String sku = product.getSku();
            for (String base : new String[]{PLUS, VIP}) {
                boolean virtualMonthly = (base + ":SUBSCRIPTION__MONTHLY").equals(sku);
                if (!base.equals(sku) && !virtualMonthly) continue;
                BillingPlanArray plans = product.getBillingPlans();
                Price price = virtualMonthly ? product.getPrice() : null;
                if (plans != null && plans.getSize() > 0) {
                    // A base SKU is safe to launch only if its single term is monthly.
                    if (!virtualMonthly && plans.getSize() != 1) continue;
                    price = null;
                    for (BillingPlan plan : plans.getElements()) {
                        PaidOffer paid = plan.getPaidOffer();
                        if (paid != null && paid.getSubscriptionTerm() == OfferTerm.MONTHLY && paid.getPrice() != null) {
                            price = paid.getPrice();
                        }
                    }
                }
                if (price == null || price.getCurrency() == null) continue;
                if ("USD".equalsIgnoreCase(price.getCurrency()) && price.getAmountInHundredths() != 100) continue;
                String localized = price.getFormatted();
                if (localized != null && !localized.trim().isEmpty()) offers.put(base, new Offer(sku, localized));
            }
        }
        if (page.hasNextPage()) return call(page::getNextPage, 10000).thenCompose(next -> readPage(next, offers));
        return CompletableFuture.completedFuture(offers);
    }
    CompletableFuture<Purchase> buy(Offer offer) {
        // The headset owns the modal until the user confirms or dismisses it.
        return call(() -> IAP.launchCheckoutFlow(offer.sku), 0);
    }
}
