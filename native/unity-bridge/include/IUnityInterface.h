#pragma once

// Minimal Unity Native Plugin API interface registry ABI header.
// Allows headless compilation of the GameStudio Unity native bridge without
// requiring a local Unity Editor installation.

#include <stdint.h>

#if defined(WIN32) || defined(_WIN32) || defined(__WIN32__) || defined(_WIN64) || defined(__CYGWIN32__)
    #define UNITY_INTERFACE_API __stdcall
    #define UNITY_INTERFACE_EXPORT __declspec(dllexport)
#elif defined(__MACH__) || defined(__ANDROID__) || defined(__linux__)
    #define UNITY_INTERFACE_API
    #define UNITY_INTERFACE_EXPORT __attribute__((visibility("default")))
#else
    #define UNITY_INTERFACE_API
    #define UNITY_INTERFACE_EXPORT
#endif

struct UnityInterfaceGUID
{
#ifdef __cplusplus
    UnityInterfaceGUID(unsigned long long high, unsigned long long low)
        : m_GUIDHigh(high), m_GUIDLow(low) {}
    UnityInterfaceGUID(const UnityInterfaceGUID& other)
        : m_GUIDHigh(other.m_GUIDHigh), m_GUIDLow(other.m_GUIDLow) {}
    UnityInterfaceGUID& operator=(const UnityInterfaceGUID& other)
    {
        m_GUIDHigh = other.m_GUIDHigh;
        m_GUIDLow = other.m_GUIDLow;
        return *this;
    }
    bool Equals(const UnityInterfaceGUID& other) const
    {
        return m_GUIDHigh == other.m_GUIDHigh && m_GUIDLow == other.m_GUIDLow;
    }
#endif
    unsigned long long m_GUIDHigh;
    unsigned long long m_GUIDLow;
};

#ifndef __cplusplus
typedef struct UnityInterfaceGUID UnityInterfaceGUID;
#endif

#ifdef __cplusplus
    #define UNITY_DECLARE_INTERFACE(NAME) struct NAME : IUnityInterface

template <typename TYPE>
inline const UnityInterfaceGUID GetUnityInterfaceGUID();

    #define UNITY_REGISTER_INTERFACE_GUID(HASHH, HASHL, TYPE) \
        template <>                                           \
        inline const UnityInterfaceGUID GetUnityInterfaceGUID<TYPE>() \
        {                                                     \
            return UnityInterfaceGUID(HASHH, HASHL);          \
        }

    #define UNITY_GET_INTERFACE_GUID(TYPE) GetUnityInterfaceGUID<TYPE>()

struct IUnityInterface {};
#else
    #define UNITY_DECLARE_INTERFACE(NAME) \
        typedef struct NAME NAME;         \
        struct NAME

    #define UNITY_REGISTER_INTERFACE_GUID(HASHH, HASHL, TYPE) \
        const UnityInterfaceGUID TYPE##_GUID = {HASHH, HASHL};

    #define UNITY_GET_INTERFACE_GUID(TYPE) TYPE##_GUID

typedef void IUnityInterface;
#endif

#define UNITY_GET_INTERFACE(INTERFACES, TYPE) \
    (TYPE*)(INTERFACES)->GetInterfaceSplit(   \
        UNITY_GET_INTERFACE_GUID(TYPE).m_GUIDHigh, \
        UNITY_GET_INTERFACE_GUID(TYPE).m_GUIDLow)

typedef struct IUnityInterfaces
{
    IUnityInterface*(UNITY_INTERFACE_API* GetInterface)(UnityInterfaceGUID guid);
    void(UNITY_INTERFACE_API* RegisterInterface)(UnityInterfaceGUID guid, IUnityInterface* ptr);
    IUnityInterface*(UNITY_INTERFACE_API* GetInterfaceSplit)(unsigned long long guidHigh, unsigned long long guidLow);
    void(UNITY_INTERFACE_API* RegisterInterfaceSplit)(unsigned long long guidHigh, unsigned long long guidLow, IUnityInterface* ptr);

#ifdef __cplusplus
    template <typename INTERFACE>
    INTERFACE* Get()
    {
        return static_cast<INTERFACE*>(GetInterface(GetUnityInterfaceGUID<INTERFACE>()));
    }

    template <typename INTERFACE>
    void Register(IUnityInterface* ptr)
    {
        RegisterInterface(GetUnityInterfaceGUID<INTERFACE>(), ptr);
    }
#endif
} IUnityInterfaces;

#ifdef __cplusplus
extern "C" {
#endif

void UNITY_INTERFACE_EXPORT UNITY_INTERFACE_API UnityPluginLoad(IUnityInterfaces* unityInterfaces);
void UNITY_INTERFACE_EXPORT UNITY_INTERFACE_API UnityPluginUnload(void);

#ifdef __cplusplus
}
#endif

struct RenderSurfaceBase;
typedef struct RenderSurfaceBase* UnityRenderBuffer;
typedef unsigned int UnityTextureID;
