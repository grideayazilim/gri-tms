import { useState, useEffect } from "react";
import { useAuth } from "../../context/AuthContext";
import { useSignupTree } from "../../hooks/data/useSignupTree";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { signUpSchema, PASSWORD_RULE_TEXT, USER_ROLE_LIST, USER_ROLE_LABELS, isUnitScopedRole } from "@timesheet/shared";
import { useToast } from "../../components/ToastBar/useToast";
import type { SignUpType } from "@timesheet/shared";

interface SignUpProps {
  onToggle: () => void;
}

function SignUp({ onToggle }: SignUpProps) {
  const [generalError, setGeneralError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const { register: authRegister } = useAuth();
  const toast = useToast();
  /* Kayıt ekranı artık programNo/employeeCount sızdıran uçları değil,
     yalnızca id + ad döndüren tek public ucu kullanıyor. */
  const { locations, unitsFor, fetchTree } = useSignupTree();

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<SignUpType>({
    resolver: zodResolver(signUpSchema),
    defaultValues: {
      username: "",
      password: "",
      role: "ADMIN",
      locationId: null,
      unitId: null,
    },
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!isLoading) {
        handleSubmit(onSubmitForm)();
      }
    }
  };

  const locationId = watch("locationId");
  const role = watch("role");
  // Birime bağlı roller (Birim Sorumlusu, Birim Yöneticisi) yerleşke ve birim seçer
  const needsUnit = role ? isUnitScopedRole(role) : false;

  // Sayfa ilk yüklendiğinde yerleşke + birim ağacını tek istekte çeker
  useEffect(() => {
    fetchTree();
  }, [fetchTree]);

  // Yerleşke seçimi temizlenirse birim seçimini de sıfırla
  useEffect(() => {
    if (!locationId) {
      setValue("unitId", null);
    }
  }, [locationId, setValue]);

  // Seçili yerleşkenin birimleri — ikinci bir istek gerekmez
  const units = unitsFor(locationId);



  const onSubmitForm = async (data: SignUpType) => {
    setGeneralError("");
    setIsLoading(true);

    /**
     * ROL BAZLI KAYIT MANTIĞI:
     * - Eğer kullanıcı ADMIN ise: Herhangi bir yerleşke veya birime bağlı değildir (null).
     * - Birime bağlı rollerde (Birim Sorumlusu, Birim Yöneticisi): Zorunlu olarak bir yerleşke ve birim seçilir.
     */
    const result = await authRegister({
      username: data.username,
      password: data.password,
      role: data.role,
      unitId: isUnitScopedRole(data.role) ? data.unitId : null,
      locationId: isUnitScopedRole(data.role) ? data.locationId : null,
    });

    if (result.success) {
      // Kayıt başarılıysa kullanıcıya bilgi ver ve giriş ekranına yönlendir (Onay bekleme süreci)
      toast({
        type: 'success',
        message: 'Kayıt başarılı! Hesabınızın onaylanması için lütfen bekleyiniz.'
      });
      onToggle(); 
    } else {
      setGeneralError(result.error || "Kayıt başarısız");
    }

    setIsLoading(false);
  };


  return (
    <>
      <h1 className="auth-page__title">Hesap Oluştur</h1>
      <p className="auth-page__subtitle">
        Devam etmek için bir hesap oluşturun.
      </p>

      <form className="auth-page__form" onSubmit={handleSubmit(onSubmitForm)} onKeyDown={handleKeyDown}>
        {/* 3. Kullanıcı Türü */}
        <div className="auth-page__field">
          <div className="floating-group">
            <select
              id="role"
              className={`input input--select ${errors.role ? 'input--error' : ''}`}
              {...register('role')}
            >
              <option value="" disabled hidden></option>
              {USER_ROLE_LIST.map((r) => (
                <option key={r} value={r}>{USER_ROLE_LABELS[r]}</option>
              ))}
            </select>
            <label className="floating-group__label" htmlFor="role">
              Kullanıcı Türü
            </label>
            {errors.role && (
              <span className="input-error-message">{errors.role.message}</span>
            )}
          </div>
        </div>

        {/* 4. Yerleşke Seçimi */}
        {needsUnit && (
          <div className="auth-page__field">
            <div className="floating-group">
              <select
                id="location"
                className={`input input--select ${errors.locationId ? 'input--error' : ''}`}
                {...register('locationId')}
              >
                <option value="" disabled hidden></option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
              <label className="floating-group__label" htmlFor="location">
                Yerleşke
              </label>
              {errors.locationId && (
                <span className="input-error-message">{errors.locationId.message}</span>
              )}
            </div>
          </div>
        )}

        {/* 5. Birim Seçimi */}
        {needsUnit && (
          <div className="auth-page__field">
            <div className="floating-group">
              <select
                id="unit"
                className={`input input--select ${errors.unitId ? 'input--error' : ''}`}
                {...register('unitId')}
                disabled={!locationId}
              >
                <option value="" disabled hidden></option>
                {units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </select>
              <label className="floating-group__label" htmlFor="unit">
                Birim
              </label>
              {errors.unitId && (
                <span className="input-error-message">{errors.unitId.message}</span>
              )}
            </div>
          </div>
        )}

        {/* 1. Kullanıcı Adı */}
        <div className="auth-page__field">
          <div className="floating-group">
            <input
              id="username"
              className={`input ${errors.username ? 'input--error' : ''}`}
              type="text"
              placeholder=" "
              {...register('username')}
            />
            <label className="floating-group__label" htmlFor="username">
              Kullanıcı Adı
            </label>
            {errors.username && (
              <span className="input-error-message">{errors.username.message}</span>
            )}
          </div>
        </div>

        {/* 2. Şifre */}
        <div className="auth-page__field">
          <div className="floating-group">
            <input
              id="password"
              className={`input ${errors.password ? 'input--error' : ''}`}
              type="password"
              placeholder=" "
              {...register('password')}
            />
            <label className="floating-group__label" htmlFor="password">
              Şifre
            </label>
            {/* Kural metni gerçek politikadan okunur */}
            <span className="input-rule-hint">{PASSWORD_RULE_TEXT}</span>
            {errors.password && (
              <span className="input-error-message">{errors.password.message}</span>
            )}
          </div>
        </div>

        <button type="submit" className="btn auth-page__btn" disabled={isLoading}>
          {isLoading ? "Hesap oluşturuluyor..." : "Hesap Oluştur"}
        </button>
      </form>

      <p className="auth-page__footer">
        Hesabın var mı?{" "}
        <span className="auth-page__link" onClick={onToggle} style={{ cursor: 'pointer' }}>
          Giriş yap
        </span>
      </p>

      {generalError && (
          <div className="input-error-box">{generalError}</div>
        )}
    </>
  );
}

export default SignUp;

